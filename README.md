# FoodBees

__*Website Overview*__
(Click the picture below)
[![Watch the website overview](https://s5.gifyu.com/images/SRDUo.png)](https://youtu.be/WWkuMtKqTQg)

## Node.js LTS configuration

This project does not ship a heavy Node toolchain, but to standardize local tooling use the latest Node.js LTS.

- Use `nvm` to install and use the latest LTS:

```bash
nvm install --lts
nvm use --lts
```

- The repository includes `.nvmrc` and `.node-version` set to `lts/*` and a GitHub Actions workflow that uses `lts/*`.

## Deploying to Render (PHP site)

Quick options:

- Quick (testing): use Render Web Service with the PHP built-in server start command.
- Recommended (production-like): push a `Dockerfile` (provided) and use Render's Docker/Service deploy.

Steps to deploy (quick method using built-in PHP server):

1. Create a Render account and connect your GitHub account.
2. In Render, choose **New** → **Web Service** and select this repository and the `master` branch.
3. For **Environment**, choose `Web Service`.
4. Set **Build Command**: leave empty.
5. Set **Start Command**: `php -S 0.0.0.0:$PORT -t .`
6. Add environment variables (in Render dashboard) matching your database:
	- `DB_HOST`, `DB_USER`, `DB_PASS`, `DB_NAME`, optionally `DB_PORT`.
7. Deploy — Render will provide a public URL when ready.

Notes:
- The PHP built-in server is OK for testing; for production use the provided `Dockerfile` that runs the app under Apache.
- Uploaded files (image/ and nid/) need writable storage. Render's persistent disks may require a paid plan — for production use S3 or another object store and update the upload logic to store files there.

If you want, I can:
- Add code to store uploads in S3 (or another object store) and patch the upload paths.
- Configure a Render service using the `Dockerfile` (create a Render web service entry in your account and point it to this repo).

