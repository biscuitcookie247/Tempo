# Tempo

A cleaner way to read your Garmin data. It uses Garmin's official Personal API, which is read-only and for your own personal, non-commercial use.

## Set it up from a phone, no computer

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/biscuitcookie247/Test)

Cloudflare asks for your Garmin key and a passcode of 12 or more characters, then gives you a web address.

## Or start it on your computer

1. Install Node.js 20 or newer from https://nodejs.org (the LTS version).
2. Windows: double-click `start.bat`. Mac: run `node server.mjs` in this folder.
3. Your browser goes to http://localhost:4820. Follow the three steps there to create a Garmin key and paste it in.
4. Set a passcode if you want Tempo on your phone.

## Put it on your phone

With a passcode set, the window running Tempo shows an address such as `http://192.168.1.20:4820`. Open it on your phone while on the same Wi-Fi. If it doesn't load, allow Node.js through Windows Firewall for private networks.

On iPhone, tap Share, then Add to Home Screen. It opens full screen like any other app. The computer has to be on.

## Use it anywhere, with the computer off

This puts Tempo on a free Cloudflare account. In this folder, run:

    npx wrangler login
    npx wrangler deploy
    npx wrangler secret put GARMIN_API_KEY
    npx wrangler secret put PASSCODE

The last two ask you to paste the value. Use a passcode of 12 or more characters, because the address is public. Tempo serves nothing until it has one. Your key is stored as a Cloudflare secret.

## Good to know

- The key lives in `data/config.json` as plain text. Don't share or upload the `data` folder.
- To change the key or passcode, delete `data/config.json` and restart. That signs out every device.
- Garmin keys last a year at most. When yours expires, make a new one and set it up again.
- New data appears after your watch syncs with Garmin Connect.
- `npm test` runs the checks against a stand-in for Garmin's servers.

## Files

- `garmin.mjs` talks to Garmin and tidies the data
- `app.mjs` handles sign-in and requests
- `server.mjs` runs it on a computer, `worker.mjs` on Cloudflare
- `public/index.html` is the whole interface
- `public/dune.js` and `public/dune.wasm` draw the scenes (dunes, cities, mountains, water and the rest), from `dune/dune.c` (run `dune/build.sh` to rebuild)

Settings > Theme groups the looks into folders. To add one, give it a line in `THEMES` and list it in `FOLDERS`, both in `public/index.html`, and add its picture to `public/themes.webp` (184x128 each, stacked in the order of `THEMES`). The version from before Dusk is kept in the `backup-before-dusk` branch.

Not made or endorsed by Garmin.
