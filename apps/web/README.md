# CoNote web (React + Vite)

Use the [root setup instructions](../../README.md#quick-start--local-development) to build the shared contracts and start the API and web client. The client runs at `http://localhost:3000` by default. Set `VITE_API_URL` in the web environment if the API is not at `http://localhost:5000`; the browser origin must match the API's `CLIENT_ORIGIN`.

Run `npm test --workspace=@conote/web` for the editor, draft, resync, and API pagination tests.

## Keyboard And Motion

- Use **Skip to content** to reach the main pane without tabbing through the sidebar. The sidebar toggle collapses the desktop rail or opens **Menu** on a narrow screen.
- Use `Ctrl+K` or `Cmd+K` to open Search. `Escape` dismisses the search or mobile drawer and returns focus to the opener. On an accepted page change, focus moves to the main pane.
- `Shift+Enter` inserts a line break, and `Ctrl+Enter` or `Cmd+Enter` adds a block below. `Escape` dismisses the slash suggestions without erasing the typed slash.
- The drawer, sidebar, and menus honor the system's reduced-motion preference. Archivo, Newsreader, and IBM Plex Mono are served locally; see the [font licenses](./public/font-licenses.txt).

## Rich Editor Preview

The continuous editor is enabled on a MongoDB replica set. Standalone MongoDB keeps the existing plain-text block editor. To preview the new editor without changing any existing database or `.env`, start a localhost-only development replica set from the repository root after `npm ci` and `npm run build`:

```powershell
# Pass the path to mongod.exe if mongod is not on PATH.
node scripts/editor-mongo.mjs
$env:MONGO_URI = 'mongodb://127.0.0.1:27018/conote_editor_dev?replicaSet=conote_editor'
npm run seed
npm run dev:api
```

In another terminal run `npm run dev:web` and open `http://localhost:3000`. The replica set has a separate data directory and accounts. To return to your old local database, set `MONGO_URI` back to its prior value in the API terminal, or open a new terminal that uses your unchanged `.env`.

- Drag across block boundaries or extend the selection with `Shift` and the arrow keys. `Ctrl+A` or `Cmd+A` selects the note body. A cross-block cut, deletion, paste, or format change saves as one batch.
- Right-click selected text or press `Shift+F10` to open CoNote formatting. Use the visible toolbar with a keyboard or touchscreen. Bold, italic, underline, and font choices are saved with the note.
- Undo and redo operate across the note, not just the current block. Remote edits are not added to local history. If a save conflicts, the draft remains visible until you explicitly reapply or discard it.

## Collaboration Demo

Use a disposable development database and two independent browser sessions, such as a regular window and an incognito window.

1. Register an owner and a teammate. In the owner's workspace, make a page with two text blocks, open **Members**, and add the teammate's registered email as **Member**. On the teammate's side, click **Refresh** beside the workspace selector, select the shared workspace, and open the page.
2. Edit different blocks in the two sessions. Both pages should update, and **All block changes saved** should only appear once pending edits are acknowledged. Reload the teammate's page directly and check that the correct workspace opens and reaches **Live**.
3. Take the teammate's session offline in browser DevTools and edit a block until **Retry save** appears. Edit the same block as the owner and wait for it to save. Bring the teammate back online. Their draft should still be visible after reconnect. Click **Retry save** and check that a conflict shows the saved version alongside the draft. Choose **Use saved version** or **Apply my draft** explicitly.
4. Add a third registered account as **Guest** and open the page in a separate session. It should show the saved content without offering editing or page creation. On a mobile viewport, check that the workspace selector is accessible from **Menu** and that closing the menu hides its controls.
