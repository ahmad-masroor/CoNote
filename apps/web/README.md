# CoNote web (React + Vite)

Use the [root setup instructions](../../README.md#quick-start--local-development) to build the shared contracts and start the API and web client. The client runs at `http://localhost:3000` by default. Set `VITE_API_URL` in the web environment if the API is not at `http://localhost:5000`; the browser origin must match the API's `CLIENT_ORIGIN`.

Run `npm test --workspace=@conote/web` for the draft, resync, and API pagination tests.

## Collaboration Demo

Use a disposable development database and two independent browser sessions, such as a regular window and an incognito window.

1. Register an owner and a teammate. In the owner's workspace, make a page with two text blocks, open **Members**, and add the teammate's registered email as **Member**. On the teammate's side, click **Refresh** beside the workspace selector, select the shared workspace, and open the page.
2. Edit different blocks in the two sessions. Both pages should update, and **All block changes saved** should only appear once pending edits are acknowledged. Reload the teammate's page directly and check that the correct workspace opens and reaches **Live**.
3. Take the teammate's session offline in browser DevTools and edit a block until **Retry save** appears. Edit the same block as the owner and wait for it to save. Bring the teammate back online. Their draft should still be visible after reconnect. Click **Retry save** and check that a conflict shows the saved version alongside the draft. Choose **Use saved version** or **Apply my draft** explicitly.
4. Add a third registered account as **Guest** and open the page in a separate session. It should show the saved content without offering editing or page creation. On a mobile viewport, check that the workspace selector is accessible from **Menu** and that closing the menu hides its controls.
