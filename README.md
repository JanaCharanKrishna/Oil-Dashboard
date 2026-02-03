# Real-Time Wellsite Operations Analytics Dashboard

## What this is

A real-time operator dashboard for wellsite telemetry with alerts, outlier detection, and report generation.
Reports are stored in Postgres and exported to AWS S3 (CSV/JSON/PDF) with presigned URLs.

## Tech Stack

- Frontend: React (Vite), Tailwind/Shadcn UI
- Backend: Node.js + Express
- Databases: PostgreSQL, MongoDB, Redis
- Cloud: AWS S3 (artifacts), EC2 (deployment)

## Run locally (dev)

### 1) Start databases

```bash
cd back-end
docker compose up -d
```
