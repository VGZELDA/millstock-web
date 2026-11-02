# MillStock browser app

Expo Router + React Native Web screens for the Netlify/Supabase deployment.

See [the root README](../README.md) and [the A-to-Z deployment guide](../DEPLOYMENT.md).
Install dependencies from the root and this directory using the committed npm lockfiles.
Run `npm run dev` **from the repository root** to include the serverless `/api` routes.
`npm run web` here only starts Expo; it does not start the backend.

Environment: copy `.env.example` to `.env` and fill in the two public Supabase values.
The service-role/server secret belongs only in the root `.env` and Netlify Functions.

The website keeps the existing mobile-friendly screens and adds a constrained desktop login form.
The old native build scripts are retained, but the supported deployment in this migration is the web app.
