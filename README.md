# FoodBees — Web Food Rescue Platform

FoodBees is a web-based non-profit food rescue, conservation, and redistribution system built for Bangladesh. Everything runs directly in the browser — **no mobile app required**.

## Core Workflow

1. **Registration & Admin NID Verification**: Donors and volunteers register online and upload their Bangladesh NID PDF. Admins inspect NID documents securely inside the Admin Control Center and approve or reject accounts.
2. **Items Collection**: Verified donors post surplus cooked food, dry staples, or clothes with pickup location, Dhaka area, estimated servings, hygiene notes, and safe consumption window.
3. **Processing & Conservation**: Verified volunteers claim open pickups, collect items, inspect hygiene/freshness/packaging, and log conservation checks.
4. **Rapid Distribution**: Volunteers distribute meals to underprivileged communities and log location + people served, automatically updating live homepage and donor impact statistics.

## Quick Start (Local)

Requires **Node.js 22.5+** (tested on Node.js 24 LTS).

```bash
npm install
npm start
```

Open **http://localhost:3000** in your browser.

- **With `DATABASE_URL` set** (in `.env` or host environment): connects to **Neon PostgreSQL** and stores all records, sessions, NID PDFs, and photos persistently in Postgres.
- **Without `DATABASE_URL`**: automatically uses a local SQLite database (`data/foodbees.db`) with zero setup.

### Demo Accounts (Seeded Automatically on First Boot)

| Role | Identifier | Password | Status |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin` | `admin123` | Active |
| **Verified Donor** | `donor@foodbees.org` | `donor123` | Approved |
| **Pending Donor** | `pending.donor@foodbees.org` | `donor123` | Pending NID Review |
| **Verified Volunteer** | `volunteer@foodbees.org` | `volunteer123` | Approved |
| **Pending Volunteer** | `pending.vol@foodbees.org` | `volunteer123` | Pending NID Review |

## Deploying on Render Free Tier + Neon PostgreSQL

Because Render's Free Tier has an ephemeral disk, FoodBees stores **all tables, sessions, NID PDFs, and uploaded photos inside Neon PostgreSQL** when `DATABASE_URL` is configured—so nothing is lost across restarts or redeploys.

1. Create a free PostgreSQL database at [neon.tech](https://neon.tech) and copy your **Connection String** (`postgresql://...`).
2. Create a **New Web Service** on Render connected to this repository (either **Docker** using the included `Dockerfile`, or **Node** with `npm install` / `npm start`).
3. In Render **Environment Variables**, add:
   - `DATABASE_URL` = your Neon PostgreSQL connection string
   - `NODE_ENV` = `production`
   - `ADMIN_DEFAULT_PASSWORD` = *(optional)* strong initial password for the `admin` account
4. Deploy — tables and initial data initialize automatically on first boot.
