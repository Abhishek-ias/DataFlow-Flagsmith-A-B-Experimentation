# DataFlow — Flagsmith A/B Experimentation Demo

> **Toggle Wars Hackathon submission** · Track 01: Test Something Real

A minimal but complete A/B test on a real web application, powered by **Flagsmith Experimentation**. The experiment tests whether changing a hero CTA button from *"Get Started"* to *"Start Free Trial"* increases click-through rate.

---

## 🧪 What's being tested

| | Control | Variant B |
|---|---|---|
| **Button copy** | "Get Started" | "Start Free Trial" |
| **Hypothesis** | — | "Start Free Trial" copy will increase button clicks vs "Get Started" |
| **Metric** | `button_click` event (occurrence) | same |
| **Split** | 85% | 15% |

Each visitor is assigned a stable identity (cookie-based UUID). Flagsmith buckets them into a variant, records an **exposure** automatically via `getExperimentFlag`, and tracks the **conversion** (`button_click`) when they click the button. The warehouse joins exposures and conversions per identity and computes Bayesian statistics.

---

## 🏗️ How Flagsmith is integrated

```
Visitor hits /
  └─► server.js reads/sets userId cookie
  └─► flagsmith.getExperimentFlag('button_copy_test', userId)
        ├── Records exposure event automatically
        └── Returns variant value: 'control' | 'Start Free Trial'
  └─► Renders HTML with correct button text

Visitor clicks button
  └─► POST /api/convert { userId }
  └─► flagsmith.trackEvent('button_click', { identifier: userId })
        └── Conversion event sent to warehouse
```

**Flagsmith objects used:**

| Object | Name / ID |
|---|---|
| Feature flag | `button_copy_test` (multivariate) |
| Variation | `variant_b` — "Start Free Trial" |
| Metric | `Button Click` — `button_click` event, occurrence |
| Experiment | `Button Copy Test` — Bayesian, running |
| Environment | Development |

---

## 🚀 Run locally

### Prerequisites
- Node.js 18+
- A Flagsmith Cloud account (free tier works)
- The experiment already created (see [Setup](#flagsmith-setup) below)

### 1. Clone & install

```bash
git clone https://github.com/YOUR_USERNAME/flagsmith-ab-demo
cd flagsmith-ab-demo
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env and add your Flagsmith environment key
```

`.env`:
```
FLAGSMITH_ENVIRONMENT_KEY=your_environment_key_here
PORT=3000
```

### 3. Start the server

```bash
npm run server
```

Open [http://localhost:3000](http://localhost:3000). Each browser tab (or incognito window) gets a unique user ID and may land in a different variant.

---

## 🔩 Flagsmith Setup

If recreating from scratch:

```bash
# 1. Install CLI
npm install -g @flagsmith/cli

# 2. Login & bind project
flagsmith login
flagsmith init --project <project-id> --environment <env-key>

# 3. Create multivariate flag
flagsmith feature create button_copy_test --value control --enabled
flagsmith feature variant add button_copy_test --value "Start Free Trial" --key variant_b --weight 0

# 4. Create metric (via API)
echo '{"name":"Button Click","aggregation":"occurrence","direction":"up","definition":{"version":1,"event":"button_click"}}' \
  | flagsmith api api/v1/environments/<env-key>/experiment-metrics/ --method POST --input -

# 5. Create experiment (use flag id, metric id, variant id from above)
# See scripts/setup.md for the full JSON body

# 6. Start experiment
flagsmith api api/v1/environments/<env-key>/experiments/<id>/start/ --method POST
```

---

## 📁 Project structure

```
.
├── server.js        # Express server — flag evaluation, event tracking
├── demo.js          # Single-user CLI walkthrough
├── simulate.js      # 200-user traffic simulation
├── package.json
├── .env             # Environment key (not committed)
├── .env.example     # Template
└── README.md
```

---

## 📊 Results

Live experiment dashboard:
> https://app.flagsmith.com/project/56827/environment/i9DYkVgUwWmiDsvJEA2nFx/experiments/1457

After running simulate.js (200 users, 60% conversion rate):

| Variant | Exposures | Conv. rate | Win probability |
|---|---|---|---|
| control ("Get Started") | 107 | 66.4% | **85%** |
| variant_b ("Start Free Trial") | 94 | 59.6% | 15% |

> With simulated traffic the difference is noise (CI crosses zero). Real user behaviour would reveal a genuine winner.

---

## 🛠️ Tech stack

- **Runtime:** Node.js v22
- **Framework:** Express.js
- **Feature flags & experimentation:** [Flagsmith](https://flagsmith.com) (`@flagsmith/nodejs` ^9.1.0)
- **SDK events:** `enableEvents: true` → exposures via `getExperimentFlag`, conversions via `trackEvent`
- **Warehouse:** Flagsmith managed warehouse (ClickHouse-backed)
- **Statistics:** Bayesian (Flagsmith computes lift, CI, chance-to-win)
