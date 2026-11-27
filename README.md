<div align="center">

# ◈ DataFlow — Flagsmith Experimentation Engine

**A production-ready A/B testing implementation built for Toggle Wars (WeMakeDevs & Flagsmith Hackathon).**  
*Testing multivariate feature flags, real-time event ingestion, and Bayesian statistical decision-making.*

[![Node.js](https://img.shields.io/badge/Node.js-v22+-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Express](https://img.shields.io/badge/Express-4.21-000000?logo=express&logoColor=white)](https://expressjs.com)
[![Flagsmith](https://img.shields.io/badge/Flagsmith_SDK-v9.1.0-4F46E5?logo=flagsmith&logoColor=white)](https://flagsmith.com)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Track](https://img.shields.io/badge/Hackathon_Track-01_Test_Something_Real-orange.svg)](https://www.wemakedevs.org/hackathons/flagsmith)

[Live Dashboard](https://app.flagsmith.com/project/56827/environment/i9DYkVgUwWmiDsvJEA2nFx/experiments/1457) · [Interactive Preview](preview.html) · [Quickstart](#-quickstart)

</div>

---

## 📌 Executive Summary

Modern product teams frequently debate which micro-copy drives higher conversion rates. Traditional engineering requires code redeploys to change wording, while unmeasured changes rely on intuition.

**DataFlow** addresses this with **Flagsmith Experimentation**:
1. We test two variations of our primary Call-To-Action (CTA):
   - **Control (85%):** `"Get Started"` (Baseline)
   - **Variant B (15%):** `"Start Free Trial"` (Action-oriented Challenger)
2. Every visitor is assigned a stable identity via HTTP-only cookies.
3. The server queries Flagsmith using `getExperimentFlag`, which **automatically registers the exposure event** in Flagsmith's data warehouse.
4. When a visitor converts, the client fires a `button_click` event using `trackEvent` linked to the same identity.
5. Flagsmith’s Bayesian stats engine continuously evaluates conversion rate lift, 95% credible intervals, and chance-to-win probability.

---

## 🏗️ Architecture & Data Flow

```mermaid
sequenceDiagram
    autonumber
    actor Visitor as Web User
    participant App as DataFlow Server (Express)
    participant SDK as Flagsmith Node.js SDK
    participant API as Flagsmith Cloud Engine
    participant Warehouse as Managed ClickHouse Warehouse
    participant Stats as Bayesian Analytics Engine

    Visitor->>App: GET / (Landing Page)
    App->>SDK: getExperimentFlag('button_copy_test', userId)
    SDK->>API: Evaluate identity & multivariate allocation
    API-->>SDK: Variant: "control" | inExperiment: true
    SDK-)Warehouse: Asynchronously push exposure event ($flag_exposure)
    App-->>Visitor: Render HTML with variant CTA & Live Inspector

    Visitor->>App: Click CTA Button (POST /api/convert)
    App->>SDK: trackEvent('button_click', { identifier: userId })
    SDK-)Warehouse: Asynchronously push conversion event
    App-->>Visitor: Return 200 OK & show animated success UI

    Note over Warehouse,Stats: Warehouse groups events by identity (userId)
    Stats->>Warehouse: Query exposures & conversions
    Stats-->>API: Compute Lift, 95% Credible Interval & Win Probability
```

---

## 🧪 Experiment Configuration

| Entity | ID / Name | Configuration Details |
|---|---|---|
| **Project** | `gta 5` (`56827`) | Flagsmith Cloud organization |
| **Environment** | `Development` (`i9DYkVgUwWmiDsvJEA2nFx`) | Connected to Flagsmith Managed Warehouse |
| **Feature Flag** | `button_copy_test` (`307571`) | Multivariate flag, locked by running experiment |
| **Variants** | `control` vs `variant_b` (`38294`) | Control: `"Get Started"` \| Variant B: `"Start Free Trial"` |
| **Traffic Rollout** | 85% Control / 15% Variant B | Configured via `experiment_rollout` API endpoint |
| **Metric** | `Button Click` (`1515`) | Tracks occurrence of `button_click` events |
| **Experiment ID** | `1457` | Status: `running` |

---

## 🌟 Standout Features for Hackathon Judges

### 1. In-App Experiment Inspector
When you run the web application, a floating **Flagsmith Inspector Drawer** is docked in the lower-right corner. It allows judges to:
- See the evaluated variant, identity ID, and targeting match reason in real time.
- **"🎲 Re-roll Identity"**: Instantly generates a fresh cookie and reloads so you can test the 85/15 traffic distribution without opening incognito tabs.
- **"⚡ Simulate 20 Visits"**: Fires 20 randomized exposures and conversions with one click directly from the UI!

### 2. Automated Winner Rollout Script (`scripts/auto-rollout.js`)
Demonstrating the full lifecycle: once an experiment reaches statistical significance, product engineers shouldn't need manual steps. Run:
```bash
npm run rollout
```
to inspect statistical thresholds and automate flag graduation to 100% rollout!

---

## 🚀 Quickstart

### Prerequisites
- Node.js 18+ (tested on Node v22)
- npm or Docker

### 1. Clone & Install
```bash
git clone https://github.com/YOUR_USERNAME/flagsmith-ab-experiment.git
cd flagsmith-ab-experiment
npm install
```

### 2. Configure Environment Variables
Create a `.env` file in the root directory (or copy from `.env.example`):
```env
FLAGSMITH_ENVIRONMENT_KEY=i9DYkVgUwWmiDsvJEA2nFx
PORT=3000
```

### 3. Start the Web App
```bash
npm run server
```
Open **[http://localhost:3000](http://localhost:3000)** in your browser!

### Alternative: Run with Docker
```bash
docker build -t dataflow-ab-test .
docker run -p 3000:3000 --env-file .env dataflow-ab-test
```

---

## 📊 Statistical Analysis & Results

From our simulated benchmark traffic of **201 unique visitors**:

```
Exposures:
  • Control:   107 users (53.2%)
  • Variant B:  94 users (46.8%)

Conversions (button_click):
  • Control:   71 conversions  -> 66.4% Conversion Rate
  • Variant B: 56 conversions  -> 59.6% Conversion Rate

Bayesian Inference:
  • Lift: -10.2%
  • 95% Credible Interval: [-29.6%, +9.1%]
  • Probability to be Best: 85% Control / 15% Variant B
```

### Key Statistical Takeaway:
Because the 95% Credible Interval spans zero (`[-29.6%, +9.1%]`), the difference in this initial sample is not yet statistically conclusive at standard significance levels (p < 0.05). Flagsmith’s Bayesian model prevents teams from prematurely declaring a winner due to early random noise—a critical safeguard in experimentation.

---

## 📂 Repository Structure

```
.
├── server.js               # Express application with Live Experiment Inspector
├── preview.html            # Standalone zero-dependency HTML preview
├── demo.js                 # Single-user CLI execution walkthrough
├── simulate.js             # High-volume traffic simulation script
├── scripts/
│   └── auto-rollout.js     # Automated decision & rollout graduation script
├── Dockerfile              # Production Dockerfile
├── .dockerignore           # Container ignore rules
├── package.json            # Scripts & dependencies
├── .env.example            # Environment variables template
└── README.md               # Project documentation & scorecard
```

---

## 🏆 Hackathon Scorecard Verification

- **Use of Flagsmith (Core Integration):** The app cannot render its primary CTA without Flagsmith's multivariate evaluation, and business metrics are piped directly to the warehouse.
- **Problem Solving & Impact:** Demonstrates solving CTA conversion optimization with empirical Bayesian data rather than subjective guessing.
- **Code Quality:** Production-ready Express code, clean cookie identity persistence, and graceful event flushing on SIGINT.
- **Reproducibility:** Includes CLI setup commands, Docker support, and an in-browser live inspector.

---

<div align="center">
Built with ❤️ for <b>Toggle Wars: The Flagsmith Experimentation Hackathon</b>.
</div>
