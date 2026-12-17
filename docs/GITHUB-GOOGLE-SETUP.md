# Putting the simulator online: GitHub Pages + Google sign-in

This puts the web app on a free GitHub Pages site. Users sign in with any
Google account, and their saved models go into a folder in **your** Google
Drive. There is no server for you to run or pay for.

```
 Browser (GitHub Pages site)
   |  1. "Sign in with Google"  -> Google gives the page a signed ID token
   |  2. save / open / list     -> sent with the token
   v
 Google Apps Script web app (runs as you)
   |  checks the token with Google, then reads/writes
   v
 Your Google Drive: "Warehouse Simulator data"/user-<id>/...
```

It takes about 20 minutes, in three parts. Do them in this order, because each
part needs an address from the one before.

## Part A: GitHub (the website)

1. Sign in at <https://github.com> (create a free account if you have none).
2. Create a **new public repository** named `warehouse-simulator`. Leave it
   empty: don't add a README, .gitignore or licence.
3. Upload the code (Claude does this for you with `git push`; GitHub asks you
   to sign in the first time).
4. In the repository: **Settings → Pages → Build and deployment → Source:
   GitHub Actions**.
5. Open the **Actions** tab. When "Publish to GitHub Pages" shows a green tick
   (a few minutes), the site is live at
   `https://<your-github-username>.github.io/warehouse-simulator/`.

At this point everything works except signing in: users can save Excel/JSON
files.

## Part B: Google Cloud (the sign-in button)

Use your Google Workspace account.

1. Go to <https://console.cloud.google.com>. Create a project, e.g.
   *Warehouse Simulator*.
2. Open **Google Auth Platform** (search "OAuth consent screen" if you can't
   find it) and click **Get started**:
   - App name: *Warehouse Simulator (experimental)*; support email: yours.
   - Audience: **External**, so people outside your Workspace can sign in.
   - Contact email: yours. Accept the policy and click **Create**.
3. **Audience → Publish app → Confirm.** The app only asks for name and email,
   so Google doesn't need to review it. (If you leave it in *Testing*, only
   the emails you list under *Test users* can sign in, up to 100.)
4. **Clients → Create client**:
   - Application type: **Web application**.
   - Authorized JavaScript origins: `https://<your-github-username>.github.io`
     (only the part up to `.io`, no path, no trailing slash). Add
     `http://localhost:8000` too if you want to try it on your own computer.
   - Leave redirect URIs empty. Click **Create**.
5. Copy the **Client ID** (ends in `.apps.googleusercontent.com`). It is not a
   secret; it will be visible in the website's code.

## Part C: Google Apps Script (the storage)

1. Go to <https://script.google.com> → **New project**. Name it
   *Warehouse Simulator storage*.
2. Delete what is in `Code.gs` and paste the whole of
   [apps-script/Code.gs](../apps-script/Code.gs).
3. **Project Settings** (gear icon): tick **Show "appsscript.json" manifest
   file in editor**. Back in the editor, replace `appsscript.json` with
   [apps-script/appsscript.json](../apps-script/appsscript.json). Save.
4. **Project Settings → Script properties → Add script property**:
   - `CLIENT_ID` = the Client ID from Part B.
   - Optional `ALLOWED_USERS` = who may save, e.g.
     `ann@gmail.com, @yourcompany.com`. Leave it out to allow any Google
     account.
   - Optional `MAX_MODELS` = most models per user (default 200).
5. **Deploy → New deployment → gear → Web app**:
   - Execute as: **Me**.
   - Who has access: **Anyone**.
   - Click **Deploy**, then **Authorize access** and allow it. Google warns that
     the app isn't verified because it's your own script: choose *Advanced →
     Go to Warehouse Simulator storage*. It asks for Google Drive (to keep the
     models) and for connecting to external services (to check sign-ins with
     Google).
6. Copy the **Web app URL** (ends in `/exec`).

> If "Anyone" is missing from *Who has access*, your Workspace admin has
> blocked sharing scripts outside your organisation. Either ask them to allow
> it, or choose "Anyone within <your organisation>", but then only your
> Workspace users can sign in.

## Part D: connect them

Put both values in [config.js](../config.js) and push (Claude can do this):

```js
window.WSIM_CONFIG = {
  googleClientId: '1234-abc.apps.googleusercontent.com',
  storageUrl: 'https://script.google.com/macros/s/AKfy.../exec',
};
```

After the Actions run finishes, reload the site: the top right says **Sign in
with Google**.

## Living with it

- **Where the data is:** in your Drive, folder *Warehouse Simulator data*, one
  folder per user (named `user-<Google id>`, with the user's email in its
  description). Each model is a JSON file. You can see everyone's models;
  users can't see each other's.
- **Changing the script later:** paste the new code, then **Deploy → Manage
  deployments → edit (pencil) → Version: New version → Deploy**. The URL stays
  the same.
- **Removing someone:** set `ALLOWED_USERS`, or delete their folder.
- **Sign-in lasts about an hour.** After that the page asks users to sign in
  again. Nothing on the canvas is lost.
- **Limits:** Apps Script has daily quotas (tens of thousands of calls a day).
  That is plenty for testing, but not for heavy company-wide use. The Drive
  storage counts against your own quota.
- **Turning cloud saving off:** empty both values in `config.js` and push, or
  disable the deployment in Apps Script.
