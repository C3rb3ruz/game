# Last Fish online rooms

## Run locally

Install Node.js 18 or newer, then open a terminal in this folder and run:

```powershell
npm install
npm start
```

Open <http://localhost:3000>. Choose **Play Online**, create a room, and share
the six-character code. Friends open the same address, choose **Play Online**,
and join with that code. Run `npm test` to check the room server.

The host's browser runs the game rules and must stay open. If a guest disconnects,
their character becomes a bot. Rooms are held in memory and disappear when the
server restarts. This is intended for casual games with people you trust; a
dedicated, cheat-resistant game server would require moving the rules into Node.js.

## Put it on the internet

Deploy this folder as a Node.js web service on a host that supports WebSockets
(for example, Render or Railway):

1. Push the project files to a Git repository your hosting account can access.
2. Create a Node.js web service and set its root directory to the folder
   containing `package.json`.
3. Use `npm install` as the build command and `npm start` as the start command.
   The server reads the port from the hosting provider's `PORT` environment
   variable.
4. Open the public HTTPS URL from the host, create a room, then share both that
   URL and the room code with your friends.

Keep the server running for the whole game. Room contents are not saved across
server restarts. Check the hosting provider's current WebSocket and pricing
details before choosing a plan.
