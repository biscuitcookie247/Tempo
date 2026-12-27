# Tempo Fit

Tempo for a Fitbit band. It reads your own data from the official Google Health API, read-only. The Garmin version is separate and lives in the folder above this one.

## Set it up

1. **Cloudflare:** create a Worker from this repository. Name it `tempo-fitbit` and set the root directory to `fitbit`. Leave the build command empty. The deploy command is `npx wrangler deploy`.
2. **Google Cloud** (console.cloud.google.com), with a personal account: make a project and turn on the Google Health API.
3. In Google Auth Platform, choose External, add yourself as a test user, and add the three read-only Google Health scopes: activity and fitness, health metrics and measurements, and sleep.
4. Create an OAuth client of type Web application. The redirect address is your Worker's address followed by `/api/google`. Tempo shows it to you until setup is done.
5. **Cloudflare again:** add two secrets to the Worker, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
6. Open the Worker's address, sign in, then add it to your Home Screen.

While the Google project's status is Testing, Google ends each sign-in after 7 days. Switching it to In production should stop that.

## Good to know

- There is no database. Each phone keeps its Google sign-in in an encrypted cookie. Changing the client secret signs everyone out.
- **Energy** is Tempo's own estimate from sleep, HRV, resting heart rate and activity. It isn't a Fitbit score. The formula is `fuel()` in `public/index.html`.
- Fitbit's sleep score, readiness score, and sets and weights aren't available to other apps.
- `npm test` runs the checks against a stand-in for Google's servers.

Not made or endorsed by Google or Fitbit.
