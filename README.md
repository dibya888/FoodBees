# FoodBees: A Web Application for Distributing the Leftover Food to Underprivileged People of Dhaka City

FoodBees is a non-profit web application for collecting, conserving, and distributing leftover food and essential goods to underprivileged people across Dhaka City, Bangladesh.

---

## Core Capabilities

- **Public Website & Research Brief**:
  - Live database-backed operational ledger (people served, verified donors, verified volunteers, open pickups, and recent deliveries).
  - Comprehensive **Our Goals & National Food Research** page (`/goals`) featuring updated 2024–2025 official Bangladesh datasets (**UNEP Food Waste Index 2024**, **FAO / World Bank**, **IPC Acute Food Insecurity**, **Global Hunger Index 2024–2025**, and **NIPORT BDHS 2014–2022**) with publication-grade vector charts.
  - Working Contact & Partnership form persisted to the Admin Control Center.
- **NID Verification & Lossless PDF Compression**:
  - Donors and volunteers register online with a Bangladesh NID PDF (up to 2 MB intake).
  - Uploaded NID PDFs are validated (`%PDF-` header check), **losslessly compressed** via `pdf-lib` + max zlib Flate compression without visual or text quality degradation, enforced to **≤ 1 MB**, and stored privately in the database—accessible **only** to authenticated Admins.
  - New accounts start in `pending` status and cannot post or claim pickups until an Admin inspects their NID PDF and approves them (or rejects with feedback, enabling immediate NID re-upload).
- **Donor Portal (`/donor`)**:
  - Post surplus cooked food, dry groceries, clothes, or essentials with pickup address, Dhaka area, estimated servings, safe pickup window, hygiene notes, and optional photo.
  - Track every donation live across a 5-stage progress rail (`Posted → Claimed → Collected → Conserved → Distributed`), view assigned volunteer contact info, and inspect the timestamped audit timeline.
- **Volunteer Dispatch Desk (`/volunteer`)**:
  - Browse open pickups filtered by Dhaka area and category, sorted by urgency.
  - Atomically claim pickups and advance missions through **Stage 1: Picked Up → Stage 2: Conservation & Hygiene Check → Stage 3: Community Distribution** (recording delivery location and people served).
- **Admin Control Center (`/admin`)**:
  - Inline NID PDF inspection modal with one-click Approve or Reject (with reason).
  - Full donation oversight, manual volunteer dispatch assignment, user directory search/management, contact inquiry inbox, and admin credential updates.

---

## Tech Stack

- **Runtime & Server**: Node.js 24 LTS (`>=22.5.0`), Express 4, Helmet
- **Database**:
  - **Production**: **Neon PostgreSQL** (`pg`) via `DATABASE_URL` — stores all relational tables, cookie sessions, private NID PDFs, and uploaded photos (`BYTEA`), eliminating ephemeral-disk data loss on Render Free Tier.
  - **Local Fallback**: Built-in `node:sqlite` (`data/foodbees.db`) automatically used if `DATABASE_URL` is not set.
- **Security & Uploads**: `bcryptjs` password hashing, `HttpOnly` DB-backed session cookies, `multer` memory uploads, `pdf-lib` lossless PDF compression.
- **Frontend**: Responsive semantic HTML5, custom editorial CSS (`Fraunces`, `DM Sans`, `IBM Plex Mono`), and modular vanilla JavaScript.

---

## Quick Start (Local)

```bash
npm install
npm start
```

Open **http://localhost:3000**.

### Environment Configuration (`.env`)
Create a local `.env` file (git-ignored) if you want to connect directly to Neon PostgreSQL locally:

```env
DATABASE_URL=postgresql://<user>:<password>@<neon-host>/<db>?sslmode=require
PORT=3000
READ_ONLY_MODE=true
```

- `READ_ONLY_MODE=true` *(default)* locks all database writes, new registrations, and status changes while allowing visitors to sign in with predefined demo accounts via stateless HMAC cookies. Set `READ_ONLY_MODE=false` to unlock full live write operations.
- Leave `DATABASE_URL` unset to run zero-setup with local SQLite (`data/foodbees.db`).

### Seeded Accounts (Auto-Created on First Boot)

| Role | Identifier | Password | Verification Status |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin` | `admin123` | Active *(change in `/admin` → Credentials)* |
| **Verified Donor** | `donor@foodbees.org` | `donor123` | Approved |
| **Pending Donor** | `pending.donor@foodbees.org` | `donor123` | Pending NID Review |
| **Verified Volunteer** | `volunteer@foodbees.org` | `volunteer123` | Approved |
| **Pending Volunteer** | `pending.vol@foodbees.org` | `volunteer123` | Pending NID Review |

---

## Deploying to Render Free Tier + Neon PostgreSQL

1. Create a free PostgreSQL database on [Neon](https://neon.tech) and copy your connection string (`postgresql://...`).
2. Push this repository to GitHub (`.env` is excluded by `.gitignore`).
3. In **Render**, create or update your **Web Service** pointing to this repo:
   - **Docker**: Uses the included `Dockerfile` (`node:24-slim`) automatically; **or**
   - **Node**: Build Command `npm install`, Start Command `npm start`.
4. Add these **Environment Variables** in Render:
   - `DATABASE_URL` = your Neon PostgreSQL connection string
   - `NODE_ENV` = `production`
   - `READ_ONLY_MODE` = `true` *(locks all writes & status updates for showcase/demo; switch to `false` when ready for live signups)*
   - `SESSION_SECRET` = any long random string *(used to sign stateless read-only login cookies)*
   - `ADMIN_DEFAULT_PASSWORD` = *(optional)* custom initial admin password on a fresh database
5. Deploy — the schema and initial data initialize automatically on first boot, and all records, sessions, photos, and private NID PDFs persist permanently in Neon across Render restarts.

---

## Project Structure

```text
FoodBees/
├── server.js                  # Express app, static assets, DB photo route & portal guards
├── src/
│   ├── db.js                  # Dual-mode Neon PostgreSQL / SQLite adapter, schema & seed
│   ├── auth.js                # Cookie sessions, role guards & NID verification middleware
│   ├── uploads.js             # Multer memory storage & MIME/extension validation
│   ├── pdfCompress.js         # Lossless NID PDF compressor (2 MB intake → ≤ 1 MB stored)
│   └── routes.js              # Public, Auth, Donor, Volunteer & Admin REST API
├── public/
│   ├── index.html             # Homepage, live impact ledger, dispatch log & contact form
│   ├── goals.html             # Our Goals & 2024–2025 Bangladesh food/nutrition charts
│   ├── how-it-works.html      # 5-step operational protocol & food safety guidelines
│   ├── team.html              # Team members & academic supervisor
│   ├── register.html          # Donor & Volunteer signup with NID PDF upload
│   ├── login.html             # Unified Donor / Volunteer / Admin login
│   ├── donor.html             # Donor Portal
│   ├── volunteer.html         # Volunteer Dispatch Desk
│   ├── admin.html             # Admin Control Center
│   └── assets/
│       ├── styles.css         # Editorial & operational design system
│       └── app.js             # Shared navbar, footer, API client & timeline modal
├── image/                     # Brand logo, favicon, HD photography & team portraits
├── Dockerfile                 # Production Node 24 Docker image for Render
└── package.json
```

---

## Team & Supervision

- **Dibya Jyoti Dhar** — Student, North South University (NSU)
- **Iffat Aurin** — Student, North South University (NSU)
- **Supervisor**: **Mohammad Rezaul Islam**, Senior Lecturer, North South University
