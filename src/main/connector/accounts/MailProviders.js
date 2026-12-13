// What differs between mail providers, one class each:
//
//   MailProvider       abstract: its name, the API host its accounts may reach, whether an account may read the
//                      calendar, how a sign-in starts and how a token is refreshed
//     GmailProvider    Google (Gmail and Google Calendar)
//     OutlookProvider  Microsoft (Outlook mail and calendars through Graph)
//
// A provider works on the settings MailAccounts keeps (its `accounts` argument: config, encrypt, decrypt, open).
const OAuth = require('../../util/OAuth');
const Http = require('../../util/Http');

const GOOGLE_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/calendar.readonly'].join(' ');
const MICROSOFT_SCOPES = 'openid email offline_access User.Read Mail.ReadWrite Calendars.Read';
// Outlook accounts signed in before calendars were supported granted only these. A refresh may not ask for more than
// was granted, so they keep refreshing with these (mail keeps working) until you reconnect them for the calendar.
const MICROSOFT_MAIL_SCOPES = 'openid email offline_access User.Read Mail.ReadWrite';

class MailProvider {
  constructor(accounts) {
    if (new.target === MailProvider) throw new TypeError('MailProvider is abstract: extend it');
    this.accounts = accounts;
  }
  get id() { throw new Error(`${this.constructor.name}: id isn't set`); }
  get name() { throw new Error(`${this.constructor.name}: name isn't set`); }
  get apiHost() { throw new Error(`${this.constructor.name}: apiHost isn't set`); } // the only host its accounts may reach
  static canReadCalendar() { return false; }
  // where to look when the service keeps refusing a sign-in that worked
  get setupHint() { return 'check the app you registered for Workmate Desk with this provider.'; }
  // signs in through the browser -> { email, tokens, scope }
  async signIn() { throw new Error(`${this.constructor.name}: signIn() isn't implemented`); }
  // a fresh access token for one account -> the token endpoint's answer
  async refresh() { throw new Error(`${this.constructor.name}: refresh() isn't implemented`); }
  reconnect(account) { return this.signIn({ hint: account.email }); }

  get config() { return this.accounts.config; }
  async userInfo(url, accessToken) { return (await Http.send(url, { headers: { Authorization: `Bearer ${accessToken}` } }, { name: this.name })).json(); }
}

class GmailProvider extends MailProvider {
  get id() { return 'google'; }
  get name() { return 'Google'; }
  get apiHost() { return /^[a-z0-9-]+\.googleapis\.com$/i; }
  get setupHint() { return 'check your Google Cloud project: the Gmail API and the Google Calendar API must both be turned on.'; }
  // the calendar comes from a Gmail account that granted it
  static canReadCalendar(account) { return /calendar/i.test(String(account?.scope || '')); }

  async signIn({ clientId, clientSecret, hint } = {}) {
    clientId = (clientId || this.config.google.clientId || '').trim();
    clientSecret = (clientSecret || this.accounts.decrypt(this.config.google.secret) || '').trim();
    if (!clientId.endsWith('.apps.googleusercontent.com')) throw new Error('Client ID should end with .apps.googleusercontent.com');
    if (!clientSecret) throw new Error('Client secret is required');
    const { code, verifier, redirectUri } = await OAuth.signIn({
      open: this.accounts.open, name: 'Google',
      authorizationUrl: (redirect, state, challenge) => OAuth.withQuery('https://accounts.google.com/o/oauth2/v2/auth', {
        client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: GOOGLE_SCOPES, code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent', state, login_hint: hint,
      }),
    });
    const tokens = await OAuth.tokenPost('https://oauth2.googleapis.com/token', { client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri }, 'Google sign-in');
    if (!tokens.refresh_token) throw new Error('Google did not return a refresh token, try again');
    this.config.google = { clientId, secret: this.accounts.encrypt(clientSecret) };
    const user = await this.userInfo('https://openidconnect.googleapis.com/v1/userinfo', tokens.access_token);
    return { email: user.email, tokens, scope: tokens.scope };
  }

  refresh(account) {
    return OAuth.tokenPost('https://oauth2.googleapis.com/token', { client_id: this.config.google.clientId, client_secret: this.accounts.decrypt(this.config.google.secret), refresh_token: this.accounts.decrypt(account.refresh), grant_type: 'refresh_token' }, account.email);
  }
}

class OutlookProvider extends MailProvider {
  get id() { return 'microsoft'; }
  get name() { return 'Microsoft'; }
  get apiHost() { return /^graph\.microsoft\.com$/i; }
  get setupHint() { return 'check the app registration in Microsoft Entra: API permissions → Microsoft Graph → Delegated must include Mail.ReadWrite, Calendars.Read and offline_access, and an admin may need to grant consent.'; }
  // A personal Outlook.com / Hotmail address signed in to a work directory comes back as a guest of it
  // (name#EXT#@something.onmicrosoft.com) with no mailbox there: its mail and calendar answer 401.
  static isGuestWithoutMailbox(address) { return /#ext#@/i.test(String(address || '')); }
  // the guest's own address: name_outlook.com#EXT#@tenant.onmicrosoft.com -> name@outlook.com
  static homeAddress(address) { const guest = /^(.*)_([^_]+)#ext#@/i.exec(String(address || '')); return guest ? `${guest[1]}@${guest[2]}` : ''; }
  // personal Microsoft accounts (Outlook.com, Hotmail, Live, MSN) sign in through the "consumers" directory
  static isPersonalAddress(address) { return /@(outlook|hotmail|live|msn|passport|windowslive)\.[a-z.]+$/i.test(String(address || '')); }
  static GUEST_HELP = 'This Microsoft sign-in is a guest login to a company directory, not your own mailbox, so there is no mail or calendar to read. Disconnect it. Then, under Add an Outlook account, set Directory (tenant) ID to consumers for an Outlook.com or Hotmail address (or your company\'s own directory ID for a work address) and click Sign in with Microsoft.';
  // once it granted Calendars.Read
  static canReadCalendar(account) { return /Calendars\.Read/i.test(String(account?.scope || '')); }
  get login() { return `https://login.microsoftonline.com/${this.config.microsoft?.tenant || 'common'}/oauth2/v2.0`; }

  async signIn({ clientId, tenant, hint } = {}) {
    clientId = (clientId || this.config.microsoft?.clientId || '').trim();
    tenant = (tenant || this.config.microsoft?.tenant || 'common').trim();
    if (!/^[0-9a-f-]{36}$/i.test(clientId)) throw new Error('Application (client) ID looks like 00000000-0000-0000-0000-000000000000');
    if (!/^[\w.-]+$/.test(tenant)) throw new Error('Directory (tenant) ID is a GUID, a domain, "consumers" or "common"');
    this.config.microsoft = { clientId, tenant };
    const { code, verifier, redirectUri } = await OAuth.signIn({
      open: this.accounts.open, name: 'Microsoft', redirectHost: 'localhost', // Entra accepts any port on http://localhost for desktop apps
      authorizationUrl: (redirect, state, challenge) => OAuth.withQuery(`${this.login}/authorize`, {
        client_id: clientId, redirect_uri: redirect, response_type: 'code', scope: MICROSOFT_SCOPES, code_challenge: challenge, code_challenge_method: 'S256', state, prompt: 'select_account', login_hint: hint,
      }),
    });
    const tokens = await OAuth.tokenPost(`${this.login}/token`, { client_id: clientId, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri, scope: MICROSOFT_SCOPES }, 'Microsoft sign-in');
    if (!tokens.refresh_token) throw new Error('Microsoft did not return a refresh token; add the offline_access permission to the app');
    const user = await this.userInfo('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName', tokens.access_token);
    const address = user.mail || user.userPrincipalName;
    if (OutlookProvider.isGuestWithoutMailbox(address)) {
      // A personal address signed in through a company directory (often the one Entra made when you registered the app)
      // comes back as its guest, with no mailbox. Sign in once more through "consumers", which only takes personal accounts.
      const home = OutlookProvider.homeAddress(address);
      if (tenant.toLowerCase() !== 'consumers' && OutlookProvider.isPersonalAddress(home)) return this.signIn({ clientId, tenant: 'consumers', hint: home });
      throw new Error(OutlookProvider.GUEST_HELP);
    }
    return { email: address, tokens, scope: tokens.scope };
  }

  refresh(account) {
    return OAuth.tokenPost(`${this.login}/token`, { client_id: this.config.microsoft.clientId, refresh_token: this.accounts.decrypt(account.refresh), grant_type: 'refresh_token', scope: OutlookProvider.canReadCalendar(account) ? MICROSOFT_SCOPES : MICROSOFT_MAIL_SCOPES }, account.email);
  }
}

const PROVIDERS = [GmailProvider, OutlookProvider];

module.exports = { MailProvider, GmailProvider, OutlookProvider, PROVIDERS, MICROSOFT_SCOPES, MICROSOFT_MAIL_SCOPES };
