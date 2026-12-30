# Pocket poker

No-limit Texas Hold'em for 2 to 9 phones. No cards, chips or dealer needed, and nothing to install on the phones.

## Play at home on the same Wi-Fi
1. Install Node.js 18 or newer on one laptop: https://nodejs.org
2. In this folder, run `node server.js`
3. Open http://localhost:3000 on the laptop, or the "Phones on same Wi-Fi" address on your phone.
4. Tap **Host a new table**. Friends scan the QR code or enter the four-letter code.

If phones can't connect, allow Node through the laptop's firewall and avoid "guest" Wi-Fi.

## Play from anywhere
Put this folder on any host that runs Node (Render, Railway, Fly.io, a VPS).
Start command: `npm start`. There is no build step, and the port comes from the `PORT` variable.
Run a single instance: tables live in that one server's memory.

## Good to know
- Restarting the server ends all tables. Free hosting plans may sleep when idle, which does the same.
- A table closes after 6 hours with nobody connected.
- If a phone locks or reloads, it returns to the same seat. A seat belongs to the browser it joined from.
- Anyone with the code can join or watch the public table, so share it only with your group.
- Chips are for scorekeeping only. There are no payments.

## Files
- `public/engine.js` rules, side pots, bots, host controls
- `public/index.html` the phone interface
- `server.js` tables and live updates
- `test.js` rules tests, run with `node test.js`

`public/qrcode.js` is qrcode-generator by Kazuhiko Arase (MIT license).
