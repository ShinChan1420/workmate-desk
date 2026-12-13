import { useEffect, useRef, useState } from 'react';
import { state, shownAddress, api, render, store, toast, errorText, BusyButton, SignInButton, WaitButton, Copy, classNames, icons, providerName, openLink, update, dropKey, hasKind } from '../models/core';
import { setTheme, applyTheme, setMuted, rescore, contrast as contrastOf, parseColor } from '../controllers/data';
import { DEFAULT_TEMPLATES, taskTemplates, taskActions, forgetHost, HOST_NAME, connectedHosts, CODE_DAYS, RUN_COUNTS, codeDays, runsPerSource, watched, setWatched, codeSources } from '../controllers/code';
import { milestoneBoards, setMilestoneBoards, asanaProjects } from '../controllers/milestones';
import { Card, Status, ConfirmButton } from './shared';
import { problemsOf } from '../controllers/accountProblems';
import { AiAssistants, AiRouting, AiPermissions, HandoffRules, HandoffChecks } from './AiSettings';
import { AutomationsSettings } from './Automations';
import { useLoad } from '../models/hooks';
import { MailCategories } from './Categories';

const IS_WINDOWS = typeof api.platform !== 'string' || api.platform === 'win32'; // the sample app in a browser counts as Windows

const fieldValue = (id) => document.getElementById(id).value; // setup fields are uncontrolled: read when you click
const ExternalLink = ({ url, children }) => <a href="#" onClick={openLink(url)}>{children}</a>;
const connect = (connectRequest) => async () => { state.config = await connectRequest(); render(); };

const BACKGROUND_CHOICES = [['aurora', 'Aurora'], ['morandi', 'Morandi'], ['mist', 'Mist'], ['graphite', 'Graphite'],['picture', 'Your picture']];


function Appearance() {
  const theme = state.ui.theme || { bg: 'aurora', mode: 'system', dim: 35 };
  const pickPicture = async () => {
    try {
      const wallpaperResult = await api.pickWallpaper();
      if (!wallpaperResult) return; // cancelled
      state.pic = wallpaperResult.url; state.ui = wallpaperResult.ui; applyTheme(); render();
    } catch (error) { toast(errorText(error)); }
  };
  return <Card badge={icons.spark} badgeClassName="look" title="Appearance" subtitle="Background and light or dark mode. Changes apply straight away.">
    <div className="swatches">{BACKGROUND_CHOICES.map(([backgroundId, backgroundLabel]) => <button key={backgroundId} className={classNames('swatch', theme.bg === backgroundId && 'on')} onClick={backgroundId === 'picture' && !state.pic ? pickPicture : () => setTheme({ bg: backgroundId })}>
      <span className={`sw-prev sw-${backgroundId}`} style={backgroundId === 'picture' && state.pic ? { backgroundImage: `url('${state.pic}')` } : undefined}>{backgroundId === 'picture' && !state.pic ? '+' : ''}</span><span>{backgroundLabel}</span></button>)}</div>
    {theme.bg === 'picture' && state.pic && <div className="row"><label className="lbl inline">Dim the picture<input type="range" id="pic-dim" min="0" max="80" defaultValue={theme.dim}
      onInput={(inputEvent) => document.documentElement.style.setProperty('--dim', String(inputEvent.target.value / 100))} onChange={(changeEvent) => setTheme({ dim: +changeEvent.target.value })} /></label>
      <button className="btn ghost tiny" onClick={pickPicture}>Choose another picture</button></div>}
    <div className="row"><label className="lbl inline">Panels<input type="range" min="40" max="100" defaultValue={theme.glass ?? 82} title="See-through to solid"
      onInput={(inputEvent) => document.documentElement.style.setProperty('--glass-alpha', String(inputEvent.target.value / 100))} onChange={(changeEvent) => setTheme({ glass: +changeEvent.target.value })} /></label>
      <span className="muted">See-through ← → Solid. Solid keeps text the same on any background.</span></div>
    <TextColour theme={theme} />
    <div className="row"><span className="muted">Mode</span><div className="seg mini">{[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']].map(([mode, modeLabel]) => <button key={mode} className={theme.mode === mode ? 'on' : ''} onClick={() => setTheme({ mode })}>{modeLabel}</button>)}</div></div>
  </Card>;
}

// WCAG contrast between the chosen text colour and the panel colour of the current mode
const contrast = (firstHex, secondHex) => contrastOf(parseColor(firstHex), parseColor(secondHex));
const TEXT_PRESETS = [['#1d1d1f', 'Black'], ['#3a3a3c', 'Graphite'], ['#1c3d6e', 'Navy'], ['#f5f5f7', 'White'], ['#ffe9a8', 'Cream']];

function TextColour({ theme }) {
  const dark = theme.mode === 'dark' || (theme.mode !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const ratio = theme.text ? contrast(theme.text, dark ? '#22222a' : '#ffffff') : 21;
  // panels switch to whichever of light or dark makes the chosen colour easier to read
  const pick = (hex) => setTheme({ text: hex, mode: contrast(hex, '#ffffff') >= contrast(hex, '#22222a') ? 'light' : 'dark' });
  return <div className="row"><span className="muted">Text</span>
    <div className="text-swatches">
      <button className={classNames('text-swatch auto', !theme.text && 'on')} onClick={() => setTheme({ text: '' })} title="Dark text in Light mode, light text in Dark mode">Auto</button>
      {TEXT_PRESETS.map(([hex, name]) => <button key={hex} className={classNames('text-swatch', theme.text === hex && 'on')} style={{ background: hex }} title={name} aria-label={`${name} text`} onClick={() => pick(hex)} />)}
      <input type="color" value={theme.text || (dark ? '#f5f5f7' : '#1d1d1f')} title="Any colour" aria-label="Pick any text colour" onChange={(changeEvent) => pick(changeEvent.target.value)} />
      {ratio < 4.5 && <span className="contrast-warn">Hard to read on {dark ? 'dark' : 'light'} panels. Switch Mode below, or pick another colour.</span>}
    </div></div>;
}

// only: 'google' or 'microsoft' shows just that provider (the setup wizard); without it both show (Settings)
function Accounts({ only = null } = {}) {
  const googleConfig = state.config.google, microsoftConfig = state.config.microsoft, list = state.config.accounts.filter((account) => !only || account.provider === only);
  const shows = (provider) => !only || only === provider;
  const title = only ? `${providerName(only)} accounts` : 'Mail accounts';
  const subtitle = { google: 'Sign in with Google: Workspace or personal Gmail. Calendar comes from your first Gmail account.', microsoft: 'Sign in with Microsoft: Outlook or Microsoft 365. Its calendar shows too (read-only).' }[only] || 'Gmail and Outlook in one inbox, as many accounts as you like. The calendar shows your first Gmail account\'s and every Outlook account\'s (read-only).';
  const remove = async (id) => {
    state.config = await api.accountRemove(id);
    state.emails = state.emails.filter((email) => email.accountId !== id); dropKey('mailNext', id);
    if (state.accountFilter === id) state.accountFilter = '';
    rescore(); render();
  };
  return <Card badge={icons.mail} badgeClassName="g" title={title} subtitle={subtitle}
    status={list.length ? <span className="status ok">{list.length} connected</span> : <span className="status">{only ? 'Not connected' : 'Required'}</span>}>
    {list.map((account) => <div key={account.id} className="row acct-row"><span><span className={classNames('src', account.provider)}>{providerName(account.provider)}</span> <b>{shownAddress(account.email)}</b>
      {account.needsReconnect ? <span className="chip red">Sign-in expired</span> : !account.canModify ? <span className="chip orange">Reconnect to mark mail read</span> : null}
        {(problemsOf(account.id).mail || problemsOf(account.id).calendar) && <span className="chip red" title={problemsOf(account.id).mail || problemsOf(account.id).calendar}>Not loading: see Mail</span>}</span>
      <span className="acct-btns"><SignInButton className="btn ghost tiny" onClick={connect(() => api.accountReconnect(account.id))}>Reconnect</SignInButton><ConfirmButton className="btn ghost tiny" confirm={`Disconnect ${shownAddress(account.email)}? You'll need to sign in again to get it back.`} busy="Disconnecting…" onConfirm={() => remove(account.id)}>Disconnect</ConfirmButton></span></div>)}

    {shows('google') && <>
    <div className="sub">Add a Gmail account</div>
    <details className="help" open={!(state.fromSettings || googleConfig.hasSecret)}><summary>Step by step: get a Google client ID (about 5 minutes, once per company)</summary>
      <p className="hint">Already have one? If a colleague or your IT admin set Workmate Desk up before, ask them for the client ID and secret and jump to step 6. One pair works for the whole company.</p>
      <ol className="steps">
        <li>Sign in to <ExternalLink url="https://console.cloud.google.com/projectcreate">Google Cloud Console</ExternalLink> with your work Google account and create a project. Any name works, for example <i>Workmate Desk</i>.</li>
        <li>Turn on the two APIs Workmate Desk uses. Open <ExternalLink url="https://console.cloud.google.com/apis/library/gmail.googleapis.com">Gmail API</ExternalLink> and click <b>Enable</b>, then open <ExternalLink url="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">Google Calendar API</ExternalLink> and click <b>Enable</b>.</li>
        <li>Open <ExternalLink url="https://console.cloud.google.com/auth/overview">Google Auth Platform</ExternalLink> and click <b>Get started</b>. Enter <i>Workmate Desk</i> as the app name and your email as the support email. For <b>Audience</b> choose <b>Internal</b>, so only people in your Workspace can use it and Google doesn't need to review it. (Personal Gmail can't pick Internal: choose External, then add your own address under Audience → Test users.)</li>
        <li>Go to <ExternalLink url="https://console.cloud.google.com/auth/clients/create">Clients → Create client</ExternalLink>. Set <b>Application type</b> to <b>Desktop app</b>, name it <i>Workmate Desk</i> and click <b>Create</b>.</li>
        <li>A box shows the <b>Client ID</b> (ends in <code>.apps.googleusercontent.com</code>) and the <b>Client secret</b> (starts with <code>GOCSPX-</code>). Copy both.</li>
        <li>Paste them below and click <b>Sign in with Google</b>. Your browser opens: pick your account and click <b>Allow</b>. If Google warns the app isn't verified, that's your own app: click <b>Advanced</b>, then <b>Go to Workmate Desk</b>.</li>
        <li>Come back here. The account appears in the list above. Repeat step 6 for each extra Gmail account.</li>
      </ol>
      <p className="hint">Older Google Cloud screens call steps 3 and 4 <i>OAuth consent screen</i> and <i>Credentials → Create credentials → OAuth client ID</i>.</p></details>
    <label className="lbl">Client ID<input className="field" id="g-id" defaultValue={googleConfig.clientId} placeholder="1234-abc.apps.googleusercontent.com" spellCheck="false" /></label>
    <label className="lbl">Client secret<input className="field" id="g-secret" type="password" placeholder={googleConfig.hasSecret ? 'Saved (leave blank to keep)' : 'GOCSPX-…'} spellCheck="false" /></label>
    <div className="row end"><SignInButton className="btn primary" onClick={connect(() => api.googleConnect(fieldValue('g-id'), fieldValue('g-secret')))}>Sign in with Google</SignInButton></div>
    </>}

    {shows('microsoft') && <>
    <div className="sub">Add an Outlook / Microsoft 365 account</div>
    <details className="help" open={!microsoftConfig.clientId}><summary>Step by step: register Workmate Desk with Microsoft (about 5 minutes, once per company)</summary>
      <p className="hint">Your IT admin may already have done this: ask for the application (client) ID and directory (tenant) ID and jump to step 5.</p>
      <ol className="steps">
        <li>Open <ExternalLink url="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade">Microsoft Entra admin center → App registrations</ExternalLink> and click <b>New registration</b>. Name it <i>Workmate Desk</i>.</li>
        <li>Under <b>Supported account types</b> pick <b>Accounts in this organizational directory only</b>. For a personal Outlook.com or Hotmail address pick <b>Accounts in any organizational directory and personal Microsoft accounts</b> instead, and enter <Copy>consumers</Copy> as the directory (tenant) ID below. Under <b>Redirect URI</b> pick <b>Public client/native (mobile &amp; desktop)</b> and enter <Copy>http://localhost</Copy>. Click <b>Register</b>.</li>
        <li>Open <b>API permissions</b> → <b>Add a permission</b> → <b>Microsoft Graph</b> → <b>Delegated permissions</b>. The list is long: type each name in <b>Start typing a permission</b> and tick it: <Copy>Mail.ReadWrite</Copy>, <Copy>Calendars.Read</Copy> and <Copy>offline_access</Copy> (under <b>OpenId permissions</b>). <b>User.Read</b> is usually there already; add it the same way if it isn't. Click <b>Add permissions</b>. If your organisation requires it, an admin clicks <b>Grant admin consent</b>.</li>
        <li>On <b>Overview</b>, copy the <b>Application (client) ID</b> and the <b>Directory (tenant) ID</b>.</li>
        <li>Paste them below and click <b>Sign in with Microsoft</b>. Pick your account in the browser and accept.</li>
      </ol>
      <p className="hint">Mail.ReadWrite is only used to mark mail read, and Calendars.Read only reads your calendar. Workmate Desk never sends, moves or deletes mail. Registered Workmate Desk before calendars were supported? Add Calendars.Read to the same registration, then click <b>Reconnect</b> on the account above.</p></details>
    <label className="lbl">Application (client) ID<input className="field" id="ms-id" defaultValue={microsoftConfig.clientId} placeholder="00000000-0000-0000-0000-000000000000" spellCheck="false" /></label>
    <label className="lbl">Directory (tenant) ID<input className="field" id="ms-tenant" key={microsoftConfig.tenant} defaultValue={microsoftConfig.tenant} placeholder="Tenant ID, or consumers for Outlook.com and Hotmail" spellCheck="false" /></label>
    <div className="row end"><SignInButton className="btn primary" onClick={connect(() => api.microsoftConnect(fieldValue('ms-id'), fieldValue('ms-tenant')))}>Sign in with Microsoft</SignInButton></div>
    </>}
  </Card>;
}

function Asana() {
  const asanaConfig = state.config.asana;
  return <Card badge="a" badgeClassName="a" title="Asana" subtitle="Your open tasks, due dates and links" status={<Status on={asanaConfig.connected} />}>
    {asanaConfig.connected ? <>
      <div className="row"><span>Signed in as <b>{asanaConfig.user?.name}</b></span><ConfirmButton className="btn ghost" confirm="Disconnect Asana? You'll need to sign in again to get it back." busy="Disconnecting…" onConfirm={async () => { state.config = await api.asanaDisconnect(); state.tasks = []; state.boards = []; state.userTaskList = null; render(); }}>Disconnect</ConfirmButton></div>
      <label className="lbl">Workspace<select className="field" value={asanaConfig.workspaceGid || ''} onChange={async (changeEvent) => { state.config = await api.asanaWorkspace(changeEvent.target.value); state.userTaskList = null; render(); }}>
        {asanaConfig.workspaces.map((workspace) => <option key={workspace.gid} value={workspace.gid}>{workspace.name}</option>)}</select></label>
    </> : <>
      <details className="help" open={!state.fromSettings}><summary>Step by step: get an Asana token (1 minute)</summary><ol className="steps">
        <li>Open <ExternalLink url="https://app.asana.com/0/my-apps">Asana developer console</ExternalLink>. (In Asana: your profile photo → <b>My settings</b> → <b>Apps</b> → <b>Manage developer apps</b>.)</li>
        <li>Under <b>Personal access tokens</b>, click <b>+ Create new token</b>, name it <i>Workmate Desk</i>, tick the agreement and click <b>Create token</b>.</li>
        <li>Click <b>Copy</b>. Asana shows the token only once; if you lose it, just make another.</li>
        <li>Paste it below, click <b>Connect Asana</b>, then pick your workspace.</li>
      </ol><p className="hint">The token acts as you: comments and changes you make here appear in Asana under your name.</p></details>
      <label className="lbl">Personal access token<input className="field" id="a-pat" type="password" placeholder="2/1234…" spellCheck="false" /></label>
      <div className="row end"><WaitButton className="btn primary" busy="Checking…" onClick={async () => { state.config = await api.asanaConnect(fieldValue('a-pat')); state.userTaskList = null; render(); }}>Connect Asana</WaitButton></div>
    </>}
  </Card>;
}

function Jira() {
  const jiraConfig = state.config.jira;
  return <Card badge="J" badgeClassName="jira" title="Jira" subtitle="Issues assigned to you, alongside your Asana tasks" status={<Status on={jiraConfig.connected} />}>
    {jiraConfig.connected ? <div className="row"><span>Signed in to <b>{jiraConfig.site.replace('https://', '')}</b> as <b>{jiraConfig.user?.name}</b></span>
      <ConfirmButton className="btn ghost" confirm="Disconnect Jira? You'll need your API token again to get it back." busy="Disconnecting…" onConfirm={async () => { state.config = await api.jiraDisconnect(); state.jira = []; state.jiraLoaded = false; if (state.boardSource === 'jira') state.boardSource = 'my'; render(); }}>Disconnect</ConfirmButton></div> : <>
      <details className="help" open={!state.fromSettings}><summary>Step by step: connect Jira Cloud (1 minute)</summary><ol className="steps">
        <li>Open <ExternalLink url="https://id.atlassian.com/manage-profile/security/api-tokens">Atlassian API tokens</ExternalLink> and click <b>Create API token</b>. Name it <i>Workmate Desk</i> and copy it.</li>
        <li>Enter your Jira site (the address you open Jira at), your Atlassian email and the token below, then click <b>Connect Jira</b>.</li>
      </ol><p className="hint">The token acts as you: comments and status changes you make here appear in Jira under your name.</p></details>
      <label className="lbl">Jira site<input className="field" id="j-site" defaultValue={jiraConfig.site} placeholder="your-company.atlassian.net" spellCheck="false" /></label>
      <label className="lbl">Atlassian email<input className="field" id="j-email" defaultValue={jiraConfig.email} spellCheck="false" /></label>
      <label className="lbl">API token<input className="field" id="j-token" type="password" spellCheck="false" /></label>
      <div className="row end"><WaitButton className="btn primary" busy="Checking…" onClick={connect(() => api.jiraConnect(fieldValue('j-site'), fieldValue('j-email'), fieldValue('j-token')))}>Connect Jira</WaitButton></div>
    </>}
  </Card>;
}

function Monday() {
  const mondayConfig = state.config.monday || {};
  const disconnect = async () => { state.config = await api.mondayDisconnect(); state.monday = []; state.mondayLoaded = false; if (state.boardSource === 'monday') state.boardSource = 'my'; render(); };
  return <Card badge="M" badgeClassName="monday" title="monday.com" subtitle="Items assigned to you, alongside your other tasks" status={<Status on={mondayConfig.connected} />}>
    {mondayConfig.connected ? <div className="row"><span>Signed in as <b>{mondayConfig.user?.name}</b>{mondayConfig.slug && <> on <b>{mondayConfig.slug}.monday.com</b></>}</span>
      <ConfirmButton className="btn ghost" confirm="Disconnect monday.com? You'll need your API token again to get it back." busy="Disconnecting…" onConfirm={disconnect}>Disconnect</ConfirmButton></div> : <>
      <details className="help" open={!state.fromSettings}><summary>Step by step: connect monday.com (1 minute)</summary><ol className="steps">
        <li>In monday.com, click your profile picture, then <b>Developers</b>. Open <b>My access tokens</b> and click <b>Show</b>, then copy the token.</li>
        <li>Paste it below and click <b>Connect monday.com</b>.</li>
      </ol><p className="hint">The token acts as you: status changes you make here appear in monday.com under your name. Workmate Desk reads your 50 most recently used boards.</p></details>
      <label className="lbl">API token<input className="field" id="m-token" type="password" spellCheck="false" /></label>
      <div className="row end"><WaitButton className="btn primary" busy="Checking…" onClick={connect(() => api.mondayConnect(fieldValue('m-token')))}>Connect monday.com</WaitButton></div>
    </>}
  </Card>;
}

function Salesforce() {
  const salesforceConfig = state.config.salesforce;
  const disconnect = async () => {
    state.config = await api.salesforceDisconnect();
    Object.assign(state.cases, { list: [], loaded: false, selection: null, detail: null, form: null, meta: null });
    render();
  };
  return <Card badge={icons.cloud} badgeClassName="sf" title="Salesforce" subtitle="Search, update and comment on Cases" status={<Status on={salesforceConfig.connected} />}>
    {salesforceConfig.connected ? <div className="row"><span>Signed in as <b>{salesforceConfig.user?.name}</b> on {salesforceConfig.instanceUrl.replace('https://', '')}</span><ConfirmButton className="btn ghost" confirm="Disconnect Salesforce? You'll need to sign in again to get it back." busy="Disconnecting…" onConfirm={disconnect}>Disconnect</ConfirmButton></div> : <>
      <details className="help" open={!(state.fromSettings || salesforceConfig.clientId)}><summary>Step by step: set up Salesforce (admin, about 10 minutes, once per company)</summary>
        <p className="hint">Your Salesforce admin does steps 1 to 3 once; then everyone only needs the consumer key.</p>
        <ol className="steps">
          <li>In Salesforce Setup, open <b>App Manager</b> and create a <b>New External Client App</b> (or <b>New Connected App</b> in older orgs) named <i>Workmate Desk</i>.</li>
          <li>Turn on OAuth. Set the callback URL to <Copy>{`http://localhost:${salesforceConfig.port}/callback`}</Copy> and add the scopes <b>Manage user data via APIs (api)</b> and <b>Perform requests at any time (refresh_token, offline_access)</b>.</li>
          <li>Tick <b>Require Proof Key for Code Exchange (PKCE)</b>, untick <b>Require secret for Web Server Flow</b> and <b>Require secret for Refresh Token Flow</b>, and save. Copy the <b>Consumer Key</b>. A new app can take up to 10 minutes to start working.</li>
          <li>Paste the consumer key below. Leave the login URL as is, or use <Copy>test.salesforce.com</Copy> for a sandbox or your My Domain address. Click <b>Sign in with Salesforce</b>.</li>
        </ol></details>
      <label className="lbl">Consumer key<input className="field" id="sf-id" defaultValue={salesforceConfig.clientId} spellCheck="false" /></label>
      <label className="lbl">Login URL<input className="field" id="sf-login" defaultValue={salesforceConfig.loginUrl || 'https://login.salesforce.com'} spellCheck="false" /></label>
      <div className="row end"><SignInButton className="btn primary" onClick={connect(() => api.salesforceConnect(fieldValue('sf-id'), fieldValue('sf-login')))}>Sign in with Salesforce</SignInButton></div>
    </>}
  </Card>;
}

// ---------- code hosts ----------
const disconnectCode = (host) => async () => { state.config = await api.codeDisconnect(host); forgetHost(host); update('code', (code) => { code.items = code.items.filter((item) => item.host !== host); }); render(); };
const connectCode = (host, fieldIds) => connect(() => api.codeConnect(host, Object.fromEntries(Object.entries(fieldIds).map(([fieldName, id]) => [fieldName, fieldValue(id)]))));

function CodeHostCard({ host, badge, title, subtitle, signedIn, steps, children, fieldIds }) {
  const hostConfig = state.config[host] || {};
  return <Card badge={badge} badgeClassName={badge.toLowerCase()} title={title} subtitle={subtitle} status={<Status on={hostConfig.connected} />}>
    {hostConfig.connected ? <div className="row"><span>Signed in as <b>{signedIn(hostConfig)}</b></span><ConfirmButton className="btn ghost" confirm="Disconnect this code host? You'll need to connect it again to get it back." busy="Disconnecting…" onConfirm={disconnectCode(host)}>Disconnect</ConfirmButton></div> : <>
      <details className="help" open={!state.fromSettings}><summary>Step by step: connect {title} (2 minutes)</summary><ol className="steps">{steps}</ol>
        <p className="hint">The token acts as you: comments and status changes you make here appear in {title} under your name.</p></details>
      {children}
      <div className="row end"><WaitButton className="btn primary" busy="Checking…" onClick={connectCode(host, fieldIds)}>Connect {title}</WaitButton></div>
    </>}
  </Card>;
}

const GitHub = () => <CodeHostCard host="github" badge="GH" title="GitHub" subtitle="Your pull requests, reviews asked of you, Actions runs and assigned issues"
  signedIn={(hostConfig) => hostConfig.user?.login} fieldIds={{ token: 'gh-token' }}
  steps={<><li>Open <ExternalLink url="https://github.com/settings/tokens/new?scopes=repo,read:org,project&description=Workmate%20Desk">GitHub → New personal access token (classic)</ExternalLink>. The <b>repo</b>, <b>read:org</b> and <b>project</b> scopes are already ticked (<b>project</b> shows your GitHub Projects as boards). Pick an expiry and click <b>Generate token</b>.</li>
    <li>If your company signs in to GitHub through single sign-on, click <b>Configure SSO</b> next to the new token and <b>Authorize</b> it for your organisation.</li>
    <li>Copy the token (it starts with <code>ghp_</code>), paste it below and click <b>Connect GitHub</b>.</li></>}>
  <label className="lbl">Personal access token<input className="field" id="gh-token" type="password" placeholder="ghp_…" spellCheck="false" /></label>
</CodeHostCard>;

const Bitbucket = () => <CodeHostCard host="bitbucket" badge="BB" title="Bitbucket" subtitle="Pull requests you opened or review, and Pipelines runs, in your recently updated repositories"
  signedIn={(hostConfig) => hostConfig.user?.name} fieldIds={{ email: 'bb-email', token: 'bb-token' }}
  steps={<><li>Open <ExternalLink url="https://id.atlassian.com/manage-profile/security/api-tokens">Atlassian API tokens</ExternalLink> and click <b>Create API token with scopes</b>. Name it <i>Workmate Desk</i>, pick an expiry and choose <b>Bitbucket</b>.</li>
    <li>Tick <Copy>read:user:bitbucket</Copy>, <Copy>read:workspace:bitbucket</Copy>, <Copy>read:repository:bitbucket</Copy>, <Copy>read:pullrequest:bitbucket</Copy>, <Copy>write:pullrequest:bitbucket</Copy>, <Copy>read:pipeline:bitbucket</Copy> and <Copy>write:repository:bitbucket</Copy> (for Start work branches), then create the token and copy it.</li>
    <li>Enter your Atlassian account email and the token below, then click <b>Connect Bitbucket</b>.</li></>}>
  <label className="lbl">Atlassian email<input className="field" id="bb-email" defaultValue={state.config.bitbucket?.email} spellCheck="false" /></label>
  <label className="lbl">API token<input className="field" id="bb-token" type="password" spellCheck="false" /></label>
</CodeHostCard>;

const AzureDevOps = () => <CodeHostCard host="azure" badge="AZ" title="Azure DevOps" subtitle="Pull requests, pipeline runs and Boards work items assigned to you"
  signedIn={(hostConfig) => `${hostConfig.user?.name} in ${hostConfig.org}`} fieldIds={{ org: 'az-org', token: 'az-token' }}
  steps={<><li>In Azure DevOps, click <b>User settings</b> (top right) → <b>Personal access tokens</b> → <b>New Token</b>. Name it <i>Workmate Desk</i> and pick your organisation.</li>
    <li>Under <b>Scopes</b> choose <b>Custom defined</b> and tick <b>Work Items: Read &amp; write</b>, <b>Code: Read &amp; write</b>, <b>Build: Read</b> and <b>Project and Team: Read</b>. Click <b>Create</b> and copy the token.</li>
    <li>Enter your organisation (the name after <code>dev.azure.com/</code>) and the token below, then click <b>Connect Azure DevOps</b>.</li></>}>
  <label className="lbl">Organization<input className="field" id="az-org" defaultValue={state.config.azure?.org} placeholder="contoso" spellCheck="false" /></label>
  <label className="lbl">Personal access token<input className="field" id="az-token" type="password" spellCheck="false" /></label>
</CodeHostCard>;

// automatic, or tick any number from the full list; value is [{ id, name }] or null
function PickList({ label, autoLabel, value, onChange, loadOptions, hint }) {
  const [query, setQuery] = useState('');
  const choosing = value !== null;
  const [options] = useLoad(loadOptions, { when: choosing, empty: [] });
  const chosen = new Set((value || []).map((option) => option.id));
  const shown = (options || []).filter((option) => option.name.toLowerCase().includes(query.trim().toLowerCase()));
  const toggle = (option) => onChange(chosen.has(option.id) ? value.filter((picked) => picked.id !== option.id) : [...value, option]);
  return <div className="pick">
    <label className="lbl inline">{label}<select className="field" value={choosing ? 'pick' : 'auto'} onChange={(changeEvent) => onChange(changeEvent.target.value === 'auto' ? null : [])}>
      <option value="auto">{autoLabel}</option><option value="pick">Let me choose</option></select></label>
    {choosing && (!options ? <p className="muted">Loading the full list…</p> : <>
      <div className="row"><input aria-label="Search" className="field search" type="search" placeholder={`Search ${options.length}`} value={query} onChange={(changeEvent) => setQuery(changeEvent.target.value)} />
        <span className="muted">{chosen.size} chosen</span>
        <button className="link-btn" onClick={() => onChange([...value, ...shown.filter((option) => !chosen.has(option.id))])}>Tick all shown</button>
        <button className="link-btn" onClick={() => onChange([])}>Clear</button></div>
      <div className="pick-list">{shown.map((option) => <label key={option.id} className="check"><input type="checkbox" checked={chosen.has(option.id)} onChange={() => toggle(option)} />{option.name}</label>)}
        {!shown.length && <p className="muted">Nothing matches</p>}</div></>)}
    {hint && <p className="hint">{hint}</p>}
  </div>;
}

const SOURCE_NOUN = { github: 'repositories', bitbucket: 'repositories', azure: 'projects' };
const CALLS_PER_SOURCE = { github: 'one call', bitbucket: 'two calls', azure: 'four or more calls' };

function CodeWatch() {
  const hosts = connectedHosts();
  if (!hosts.length) return null;
  const setNumber = (storeKey) => (changeEvent) => { store.set(storeKey, +changeEvent.target.value); render(); };
  return <Card badge={icons.eye} badgeClassName="look" title="What to watch" subtitle="How far back the Code tab looks, and which repositories and projects it reads. Pick as many as you like.">
    <details className="help"><summary>Change what the Code tab reads ({codeDays()} days, {hosts.map((host) => `${HOST_NAME[host]}: ${watched(host) ? `${watched(host).length} chosen` : 'automatic'}`).join(', ')})</summary>
    <div className="row">
      <label className="lbl inline" title="For merged and closed pull requests and for runs. Open pull requests always show, however old.">Look back<select className="field" value={codeDays()} onChange={setNumber('codeDays')}>{CODE_DAYS.map((days) => <option key={days} value={days}>{{ 365: 'a year', 0: 'all time' }[days] || `${days} days`}</option>)}</select></label>
      <label className="lbl inline">Runs per repository<select className="field" value={runsPerSource()} onChange={setNumber('codeRuns')}>{RUN_COUNTS.map((count) => <option key={count} value={count}>{count}</option>)}</select></label>
    </div>
    {hosts.map((host) => <PickList key={host} label={`${HOST_NAME[host]} ${SOURCE_NOUN[host]}`} autoLabel={`The 10 most recently active ${SOURCE_NOUN[host]}`}
      value={watched(host)} onChange={(list) => setWatched(host, list)} loadOptions={() => codeSources(host)}
      hint={`Each one costs ${CALLS_PER_SOURCE[host]} on every refresh (every 3 minutes). There's no cap. If ${HOST_NAME[host]} turns a request away, for example over its hourly limit, the Code tab keeps what it showed. Review requests in other ${SOURCE_NOUN[host]} are looked for 10 at a time on each refresh.${host === 'github' ? ' Pull requests and issues come from every repository; this choice is for Actions runs and milestones.' : ''}`} />)}
    </details>
  </Card>;
}

// status comments for a pull request's linked tasks, and what may happen on their own
function PullRequestTasks() {
  if (!connectedHosts().length) return null;
  const templates = taskTemplates(), actions = taskActions();
  const saveTemplate = (which) => (blurEvent) => store.set('taskTemplates', { ...taskTemplates(), [which]: blurEvent.target.value.trim() || DEFAULT_TEMPLATES[which] });
  const setAction = (patch) => { store.set('taskActions', { ...taskActions(), ...patch }); render(); };
  return <Card badge={icons.link} badgeClassName="look" title="Pull requests and tasks" subtitle="What a pull request posts on its linked tasks, by hand from its panel or on its own">
    <label className="lbl">While it's under review<textarea className="field" rows={2} defaultValue={templates.review} onBlur={saveTemplate('review')} /></label>
    <label className="lbl">Once it's merged<textarea className="field" rows={2} defaultValue={templates.merged} onBlur={saveTemplate('merged')} /></label>
    <p className="hint">Fill-ins: {'{pr} {link} {title} {reviewers} {branch} {source} {author} {repo}'}. Write [text](link) for a link. Clear a box to get the default back.</p>
    <div className="sub">On its own (your pull requests only)</div>
    <label className="toggle"><input type="checkbox" checked={actions.onReview} onChange={(changeEvent) => setAction({ onReview: changeEvent.target.checked })} /><span />Post the review comment on linked tasks once it has reviewers</label>
    <label className="toggle" style={{ marginTop: 10 }}><input type="checkbox" checked={actions.onMerge} onChange={(changeEvent) => setAction({ onMerge: changeEvent.target.checked })} /><span />Post the merged comment on linked tasks when it merges</label>
    <label className="lbl">Then move linked tasks to (column or status name; leave empty to not move them)<input className="field" defaultValue={actions.moveTo} placeholder="Done" onBlur={(blurEvent) => setAction({ moveTo: blurEvent.target.value.trim() })} /></label>
    <p className="hint">A task only moves where its board allows it: the Asana board needs a column with that name, and Jira's workflow must allow that status. Otherwise it stays put and you get a message. Each comment is posted once per task.</p>
  </Card>;
}

function CalendarMilestones() {
  if (!state.config.asana.connected) return null;
  return <Card badge={icons.milestone} badgeClassName="look" title="Calendar milestones" subtitle="Which Asana projects the calendar checks for milestones. Jira versions and GitHub milestones come from your issues and repositories.">
    <PickList label="Asana projects" autoLabel="My 10 busiest boards" value={milestoneBoards()} onChange={setMilestoneBoards} loadOptions={asanaProjects}
      hint="Each project costs one call per 100 tasks when the calendar loads or refreshes. Pick as many as you like." />
  </Card>;
}

// The once-per-company part of setup, from a file IT or a colleague exported. Sign-ins stay personal.
const SERVICE_NAME = { google: 'Gmail', microsoft: 'Outlook', salesforce: 'Salesforce', jira: 'Jira' };
// a team setup file: fills in the company's app registrations, so you only sign in. True when one was imported.
export async function importTeamSetup() {
  const result = await api.teamImport();
  if (!result) return false;
  const { teamFilled, ...config } = result;
  state.config = config; state.teamImports = (state.teamImports || 0) + 1; render();
  toast(`Filled in ${teamFilled.map((service) => SERVICE_NAME[service]).join(', ')}. Now sign in.`);
  return true;
}
function TeamImport() {
  return <div className="card glass"><div className="row" style={{ marginTop: 0 }}>
    <span><b>Got a team setup file?</b><br /><span className="muted">If IT or a colleague already set up Workmate Desk, import their file: it fills in the Google, Microsoft, Salesforce and Jira details below, so you only need to sign in.</span></span>
    <BusyButton className="btn primary" busy="Opening…" onClick={importTeamSetup}>Import</BusyButton></div></div>;
}
function TeamShare() {
  return <Card badge={icons.team} badgeClassName="look" title="Team setup" subtitle="Save your company's app registrations to a file colleagues can import on their first screen">
    <p className="hint">Includes the Google client ID and secret, the Microsoft application and directory IDs, the Salesforce consumer key and the Jira site. It never includes your sign-ins, tokens or keys: everyone signs in with their own accounts.</p>
    <div className="row end"><BusyButton className="btn" busy="Saving…" onClick={async () => { const file = await api.teamExport(); if (file) toast(`Saved ${file}`); }}>Export team setup</BusyButton></div>
  </Card>;
}

function McpConnection() {
  const mcpConfig = state.config.mcp || {};
  return <Card badge={icons.spark} badgeClassName="ai" title="Claude Code connection" subtitle="Let Claude Code search and use your mail, tasks, calendar and timers"
    status={mcpConfig.enabled ? <span className={classNames('status', mcpConfig.running && 'ok')}>{mcpConfig.running ? 'Connected' : 'Starting…'}</span> : <span className="status">Optional</span>}>
    {mcpConfig.enabled ? <><div className="row"><span>Claude Code can use Workmate Desk{mcpConfig.port ? ` (local port ${mcpConfig.port})` : ''}. New Claude Code sessions pick it up; restart open ones.</span>
      <ConfirmButton className="btn ghost" confirm="Disconnect Claude Code? It will no longer see your mail, tasks and calendar." busy="Disconnecting…" onConfirm={async () => { state.config = await api.mcpDisable(); render(); toast('Claude Code connection removed'); }}>Disconnect</ConfirmButton></div>
      <div className="perm"><span className="muted small" style={{ width: '100%' }}>Claude Code may read (checked by Workmate Desk on every request; anything it changes asks you here first)</span>
        {[['email', 'Email'], ['tasks', 'Tasks'], ['calendar', 'Calendar']].filter(([kind]) => hasKind(kind) || mcpConfig.share?.[kind]).map(([kind, label]) => <label key={kind} className="check"><input type="checkbox" checked={!!mcpConfig.share?.[kind]}
          onChange={async () => { state.config = await api.mcpShare({ ...mcpConfig.share, [kind]: !mcpConfig.share?.[kind] }); render(); }} />{label}</label>)}</div>
      {mcpConfig.audit?.length > 0 && <details className="help"><summary>Recent change requests ({mcpConfig.audit.length})</summary><ul className="steps">
        {mcpConfig.audit.map((entry) => <li key={entry.at + entry.tool}><b>{entry.decision === 'allowed' ? 'Allowed' : 'Declined'}</b> · {new Date(entry.at).toLocaleString()} · {entry.summary.split('\n')[0]}</li>)}</ul></details>}
    </> : <>
      <p className="hint">Adds Workmate Desk as a tool in every Claude Code session on this computer, in the terminal or the desktop app. Then ask things like <i>"what's on my plate today?"</i>, <i>"summarise the latest on my overdue tasks"</i> or <i>"link this email to the right task"</i>.</p>
      <details className="help" open={!state.fromSettings}><summary>What Claude Code can do</summary><ol className="steps">
        <li><b>Read:</b> your day at a glance, search tasks and email, read a task's full context or an email thread, your calendar.</li>
        <li><b>Act, only with your OK:</b> link an email to a task, comment on a task, start or stop an Everhour timer. Claude Code asks before each one.</li>
        <li>It stays on this computer: Claude Code talks to Workmate Desk locally with a private key, and Workmate Desk must be running.</li>
      </ol></details>
      <div className="row end"><WaitButton className="btn primary" busy="Connecting…" onClick={async () => { state.config = await api.mcpEnable(); render(); toast('Claude Code can now use Workmate Desk. Start a new Claude Code session to try it.'); }}>Connect to Claude Code</WaitButton></div>
    </>}
  </Card>;
}

function Everhour() {
  const everhourConfig = state.config.everhour;
  return <Card badge={icons.play} badgeClassName="eh" title="Everhour" subtitle="Start and stop timers on your Asana tasks" status={<Status on={everhourConfig?.connected} />}>
    {everhourConfig?.connected ? <div className="row"><span>Signed in as <b>{everhourConfig.user?.name}</b></span><ConfirmButton className="btn ghost" confirm="Disconnect Everhour? You'll need your API key again to get it back." busy="Disconnecting…" onConfirm={async () => { state.config = await api.everhourDisconnect(); state.timer = null; render(); }}>Disconnect</ConfirmButton></div> : <>
      <details className="help" open={!state.fromSettings}><summary>Step by step: connect Everhour (1 minute)</summary><ol className="steps">
        <li>Open your <ExternalLink url="https://app.everhour.com/#/account/profile">Everhour profile</ExternalLink> (in Everhour: your avatar → <b>My profile</b>).</li>
        <li>Scroll to the bottom to <b>API key</b> and copy it.</li>
        <li>Paste it below and click <b>Connect Everhour</b>.</li>
        <li>Timers only work on tasks whose Asana project is connected in Everhour. If a task says it isn't in Everhour yet, add its project under <b>Projects</b> in Everhour.</li>
      </ol></details>
      <label className="lbl">API key<input className="field" id="eh-key" type="password" spellCheck="false" /></label>
      <div className="row end"><WaitButton className="btn primary" busy="Checking…" onClick={connect(() => api.everhourConnect(fieldValue('eh-key')))}>Connect Everhour</WaitButton></div>
    </>}
  </Card>;
}

function MailSettings() {
  const setRange = (stateKey, storeKey) => (changeEvent) => { state[stateKey] = +changeEvent.target.value; store.set(storeKey, state[stateKey]); state.emails = []; rescore(); render(); }; // start fresh with the new range on the next load
  const addMutedSender = () => {
    const mutedSender = fieldValue('mute-add').trim().toLowerCase().replace(/^@/, '');
    if (!/^[^\s@]+(@[^\s@]+)?\.[^\s@]+$/.test(mutedSender) && !/^[^\s@]+@[^\s@]+$/.test(mutedSender)) { toast('Enter an email address or a domain like everhour.com'); return; }
    setMuted([...state.muted, mutedSender]);
  };
  return <Card badge={icons.mail} badgeClassName="g" title="Mail" subtitle="How much to load, and which senders to keep out of the inbox">
    <div className="row">
      <label className="lbl inline">From the last<select className="field" value={state.mailDays} onChange={setRange('mailDays', 'mailDays')}>{[[7, '7 days'], [14, '14 days'], [30, '30 days'], [90, '90 days'], [365, 'year'], [0, 'all time']].map(([days, daysLabel]) => <option key={days} value={days}>{daysLabel}</option>)}</select></label>
      <label className="lbl inline">Load up to<select className="field" value={state.mailMax} onChange={setRange('mailMax', 'mailMax')}>{[50, 100, 200, 500].map((emailLimit) => <option key={emailLimit} value={emailLimit}>{emailLimit} emails</option>)}</select></label>
    </div>
    <p className="hint">"Load more" at the bottom of the inbox always fetches older mail on top of this.</p>
    <div className="sub">Muted senders</div>
    <p className="hint" style={{ marginTop: 0 }}>Mail from these goes into one "Muted" row instead of your inbox. Use a full address or a whole domain.</p>
    <div className="chips mute-list">{state.muted.length ? state.muted.map((mutedSender) => <span key={mutedSender} className="chip gray">{mutedSender}<button className="chip-x" title="Unmute" onClick={() => setMuted(state.muted.filter((otherSender) => otherSender !== mutedSender))}>×</button></span>) : <span className="muted">Nothing muted</span>}</div>
    <div className="row"><input aria-label="Sender or domain to mute" className="field" id="mute-add" placeholder="everhour.com or name@company.com" spellCheck="false" /><button className="btn ghost" onClick={addMutedSender}>Mute</button></div>
  </Card>;
}

function General() {
  return <><Appearance />
    <Card badge={icons.gear} badgeClassName="look" title="App" subtitle="Window, start-up and notifications">
      <label className="lbl inline" style={{ marginBottom: 14 }}>When I close the window<select className="field" value={state.ui.closeAction || 'ask'} onChange={async (changeEvent) => { state.ui = await api.setCloseAction(changeEvent.target.value); render(); }}>
        {[['ask', 'Ask me'], ['widget', 'Turn into widget'], ['quit', 'Quit Workmate Desk']].map(([closeAction, closeActionLabel]) => <option key={closeAction} value={closeAction}>{closeActionLabel}</option>)}</select></label>
      <label className="toggle"><input type="checkbox" checked={!!state.ui.openAtLogin} onChange={async (changeEvent) => { state.ui = await api.openAtLogin(changeEvent.target.checked); render(); }} /><span />Open when I sign in to this computer</label>
      <label className="toggle" style={{ marginTop: 12 }}><input type="checkbox" defaultChecked={store.get('notify') !== false} onChange={(changeEvent) => store.set('notify', changeEvent.target.checked)} /><span />Notify me about new tasks, Jira issues, urgent email and Code updates</label>
    </Card></>;
}

export const SECTIONS = [
  ['email', 'Email', () => <><Accounts /><MailCategories /><MailSettings /></>],
  ['tasks', 'Tasks', () => <><Asana /><Jira /><Monday /><Salesforce /><CalendarMilestones /></>],
  ['code', 'Code', () => <><GitHub /><Bitbucket /><AzureDevOps /><CodeWatch /><PullRequestTasks /></>],
  ['ai', 'AI assistants', () => <><AiAssistants /><AiRouting /><AiPermissions /><HandoffRules /><HandoffChecks /><McpConnection /></>],
  ['automations', 'Automations', () => <AutomationsSettings />],
  ['time', 'Time tracking', () => <Everhour />],
  ['general', 'App general', () => <><General /><TeamShare /></>],
];

// a bouncing "more below" arrow when the page scrolls on and you haven't scrolled for 5 seconds
function MoreBelow({ box: scrollBoxRef }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const scrollBox = scrollBoxRef.current;
    let idleTimer;
    const restartIdleTimer = () => { setShow(false); clearTimeout(idleTimer); idleTimer = setTimeout(() => setShow(scrollBox.scrollTop + scrollBox.clientHeight < scrollBox.scrollHeight - 40), 5000); };
    restartIdleTimer();
    scrollBox.addEventListener('scroll', restartIdleTimer, { passive: true });
    return () => { clearTimeout(idleTimer); scrollBox.removeEventListener('scroll', restartIdleTimer); };
  }, [scrollBoxRef]);
  return show && <button className="more-below" aria-label="More settings below" onClick={() => scrollBoxRef.current.scrollBy({ top: scrollBoxRef.current.clientHeight * 0.7, behavior: 'smooth' })}>{icons.down}<span>More below</span></button>;
}

export default function Setup() {
  const scrollBoxRef = useRef(null);
  const currentSection = SECTIONS.find(([sectionKey]) => sectionKey === state.setupTab) || SECTIONS[0];
  const Body = currentSection[2];
  return <section className="setup" key={currentSection[0]} ref={scrollBoxRef}>
    <MoreBelow box={scrollBoxRef} />
    <div className="hero small"><h1>Settings</h1><p>Keys stay on this computer, encrypted by your operating system.</p></div>
    <nav className="set-nav"><div className="seg small" role="tablist">{SECTIONS.map(([sectionKey, sectionLabel]) =>
      <button key={sectionKey} role="tab" aria-selected={currentSection[0] === sectionKey} className={currentSection[0] === sectionKey ? 'on' : ''} onClick={() => { state.setupTab = sectionKey; render(); }}>{sectionLabel}</button>)}</div></nav>
    <Body />
  </section>;
}

// the setup cards, shared with the first-run wizard (SetupWizard.js)
export { Accounts, Asana, Jira, Monday, Salesforce, GitHub, Bitbucket, AzureDevOps, Everhour, McpConnection, TeamImport };
