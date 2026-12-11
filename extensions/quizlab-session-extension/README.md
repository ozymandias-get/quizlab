# Quizlab Site Session Bridge

The app's web chat services have local brand icons and Chrome session targets.
Gemini, AI Studio, Google Drive and NotebookLM share the **Google** target and
partition.

## Two builds of one source

This folder is the only copy of the extension code. The app prepares one of two
builds from it; the build is decided by the manifest `key`, because Chrome
derives the extension id from that key:

|              | Release build                 | Development build                   |
| ------------ | ----------------------------- | ----------------------------------- |
| Chrome name  | `Quizlab Site Session Bridge` | `Quizlab Site Session Bridge (Dev)` |
| Prepared by  | the installed app             | `npm run dev`                       |
| Bridge ports | `51999-52009`                 | `52010-52020`                       |
| Pairs with   | the installed app only        | the development app only            |

Both builds can be loaded in the same Chrome profile at the same time. They have
different ids, so `chrome.storage.local` (pairing code, profile name, queue) is
separate, and each one scans only its own port range. The bridge of each app
accepts only its own extension origin, its own pairing secret and requests that
name the matching environment, so a development extension cannot reach the
installed app and vice versa.

The public key of the development build lives in
`shared/constants/extensionRelease.ts`. Its private half was discarded on
purpose: an unpacked extension only needs the public key to pin its id, and no
secret belongs in the repository.

## Install the extension from the app

The extension ships inside Quizlab Reader; there is no separate download.

1. In Quizlab, open **Settings → AI Platforms → Chrome Integration** and press
   **Install** (**Eklentiyi kur**). The app copies the bundled extension to a
   stable folder under its user-data directory and puts that folder's path on the
   clipboard.
2. Open `chrome://extensions`, enable Developer mode and choose **Load
   unpacked**. Paste the copied path into the folder picker.
3. In Quizlab press **Eşleştir** and copy the pairing code.
4. Open the extension side panel, paste the code and press **Eşleştir**.
5. Sign in to the desired service in Chrome.
6. In Quizlab, enable that service's switch. This is separate from enabling
   its platform in **AI Platforms**.
7. In the extension side panel, press **İzin ver** for a new service and grant the
   requested site domains. Then import its session.

After an app update, press **Install** again to refresh the copied folder at
the same path, then reload the extension from `chrome://extensions`. The
installer compares the content fingerprint, so a changed file is copied even
when the version number stayed the same; Chrome still needs its Reload button
to run the new files.

## Magic Picker

The side panel can also pick the elements Quizlab's automation targets. The
feature is part of this extension; there is no second extension and no extra
build. The panel labels the tool **Magic Selector**; the app's documentation
calls it the **Magic Picker**.

1. Open the AI site in Chrome and press the extension icon.
2. Under **Sihirli Seçici**, choose the target field (**Mesaj giriş alanı** or
   **Mesaj gönder butonu**) and press **Sihirli Seçici'yi Başlat**.
3. Move the pointer over the page and click the element. The click never reaches
   the page: no message is sent, no file dialog opens and no link is followed.
   `Esc` cancels.
4. Confirm the pick in the page panel. The selector is sent to Quizlab, which
   validates it and stores it as a staged candidate. The first real send
   verifies it in Quizlab's own DOM; a working primary selector stays untouched
   until the staged candidate earns promotion through real successes.

The page-side picker is injected on demand (`content/picker.js` plus the
generated `content/selector-engine.js`) and removes every listener and overlay
when it finishes. It never holds the pairing code and never talks to the bridge
itself: signing happens in the service worker. `content/selector-engine.js` is
generated from the Electron picker sources with
`npm run generate:extension-engine`; `npm run ci:check-extension-engine` fails
when the committed file is stale.

The transfer never opens the AI site in Quizlab. The app only validates the
signed payload and writes the staged candidates, so no view, active tab, PDF
surface or focus changes and the target site does not have to be open. The
selectors are verified the first time the user sends a real message, and the
existing three-success policy decides promotion. A config write failure is
reported separately from a timeout or a broken bridge connection. A pick works
while the site's session-import switch is off: the selector transfer has its own
endpoint and never touches the cookie queue.

### Automatic detection and behavioral learning

The selector panel also offers **Otomatik Tespit Et**. It runs the same
generated engine in read-only mode:

1. semantic scoring of every visible composer and send-control candidate,
2. pair analysis (same form, same composer shell, common ancestor, distance),
3. no probe character or test message is written; a send control that appears
   only after the user's text is left for the first real send.

The result is sent through the same pair transfer with a bounded `discovery`
evidence block. Quizlab validates that evidence, keeps a working primary and
stages the new locators as candidates without opening the site. A send control
that only appears after text insertion is therefore still transferable: the
first real send resolves it in the app's own DOM. When the automatic pass cannot
produce enough evidence, the unchanged manual Magic Picker is offered for the
missing element only.

**Normal Kullanımda Öğren** installs `content/learning.js` for at most ten
minutes on the current tab. It watches trusted focus, input, Enter and click
events around the detected composer and records only element identity and
functional transitions. Message text, keystrokes, clipboard data, cookies and
network traffic are never read or forwarded. The learned pair goes through the
same staged transfer path as a manual pick.

## Develop against the extension

1. Run `npm run dev`. The development app prepares its own folder under the
   development user-data directory (`…/Quizlab Reader Dev/extension/
quizlab-session-extension-dev`) on every start.
2. Open **Settings → AI Platforms → Chrome Integration → Install extension**
   in the development app and copy the reported path.
3. Load that folder once in `chrome://extensions` (Developer mode → Load
   unpacked). Chrome shows it as **Quizlab Site Session Bridge (Dev)**.
4. Pair this build once with the development app's code. The release pairing is
   untouched; the two builds keep separate secrets and separate Chrome storage.
5. After a source change, restart `npm run dev` so the folder is refreshed, then
   press **Reload** on the extension card in `chrome://extensions`. Chrome does
   not reload an unpacked extension by itself, and the app never installs
   anything silently.

The development app never accepts the release extension, and the release app
never accepts the development one. If both apps run, each extension keeps
talking to its own app.

## More than one Chrome profile

Each Chrome profile has its own `chrome.storage.local`, so the same extension
folder can be loaded in every profile and each copy pairs independently with the
same Quizlab install. Quizlab assigns a permanent number to the first verified
request of a profile (**Profil 1**, **Profil 2**, ...). The number never moves,
is never reused after a removal, and the extension cannot pick it. The name field
in the side panel (**Bu Chrome profili**) and the rename control in Quizlab write
the same custom name; clearing it restores the numbered default.

Quizlab imports sessions from the selected profile only and refuses signed
packets from the other profiles, so two signed-in Chrome profiles never
overwrite each other. Switching the source also forgets the sessions the app
imported from the previous profile, so the old account is not left signed in
while the row points at the new profile. Removing a profile revokes its id:
while the old extension is still running its requests are refused with
`profile_revoked`, and it does not register itself again after a restart. Pair
the extension again to bring it back; it returns as a new record with the next
unused number. Removing the selected profile clears the source and does not pick
another profile automatically.

The app never writes a secret into the extension package and never hands the
pairing code out over HTTP. The extension stores the code in
`chrome.storage.local`, and every site-list and cookie request is signed with
it. Only targets enabled in Quizlab are sent to the extension. The worker
checks permission before reading cookies, reports missing permission without
reading the cookie jar, and signs each site's packet separately. The app
validates the site, enabled switch and cookie domain before writing to that
site's partition.

## Limits of cookie and storage import

The bridge transfers cookies, including HttpOnly cookies supported by Chrome's
cookies API. For a site whose sign-in also needs localStorage, the worker reads
only the keys in that site's allowlist and the app writes them into the site's
partition through a hidden origin window. DeepSeek is the first such site; its
allowlist lives in `shared/constants/siteSessionStorage.ts`. The bridge never
copies the whole localStorage, sessionStorage, IndexedDB, browser device keys or
partitioned third-party cookies. A service which binds authentication to those
stores, requires re-verification, or rejects embedded browsers can still require
manual sign-in in Quizlab. An imported status confirms the write, not a
successful authenticated visit to the service.

Domain configuration is in `shared/constants/siteSessionCookieDomains.ts` and
the storage allowlist in `shared/constants/siteSessionStorage.ts`.
Provider-specific auth domains and keys should be added only when verified;
unrelated account data is not collected speculatively. Real authenticated
Chrome/Electron login checks are separate from the mocked bridge, permission and
routing tests.

Chrome reads every cookie under the URL its `Secure` flag implies: a plain
cookie is checked against `http://<domain>/`, a `Secure` one against
`https://<domain>/`. A provider whose session cookies are plain — Google's
`SID`, `HSID`, `APISID` and `SIDCC` are — therefore needs the `http://`
host pattern next to the `https://` one in `manifest.json`. With only the
https pattern Chrome silently omits those cookies and the packet looks
complete while the imported Google session stays signed out.
