<p align="center">
  <img src="docs/assets/clueless-logo.png" alt="Clueless — Today's outfit" width="390">
</p>
<p align="center">
  <a href="README.md">한국어</a> | <a href="README.en.md">English</a>
</p>

# Clueless

- [1. About](#1-about)
- [2. Key features](#2-key-features)
- [3. System architecture](#3-system-architecture)
- [4. Technology stack](#4-technology-stack)
- [5. AI/ML and evaluation](#5-aiml-and-evaluation)
- [6. Repository and development baseline](#6-repository-and-development-baseline)
- [7. Getting started and documentation](#7-getting-started-and-documentation)
- [8. Data, security, and licensing](#8-data-security-and-licensing)

## 1. About

**Today's outfit starts in your closet.** Clueless is an MS AI School team project that connects your personal wardrobe with weather- and preference-aware outfit recommendations, virtual try-on, wear history, and a community.

The goal is to spend less time deciding what to wear and make more varied use of clothes you already own.

## 2. Key features

| Feature | Description |
| --- | --- |
| Personal wardrobe | Background removal and attribute analysis, registration after user review, item viewing and editing, and recommendation exclusions |
| Today's outfit | Combinations of owned clothes ranked using compatibility, preferences, color, trends, and weather |
| Virtual try-on | Request and view generative AI images of a selected outfit |
| Wear history | Record worn outfits and plans in a calendar, and save outfits |
| Community | Friends, OOTD posts, likes and comments, and outfit requests, proposals, and selection among friends |

The main flow is **photograph → review analysis and register → get recommendations → virtual try-on → record and share**.

## 3. System architecture

```text
React web UI
  ├─ closet-service (Spring Boot): authentication, wardrobe, records, community
  └─ recommendation-service (Spring Boot): recommendations, selection, try-on jobs
        ↕ ML integration by service
     ML API (FastAPI): garment analysis, recommendations, image processing
        ├─ PyTorch / FashionCLIP / U²-Net / team-trained classifiers and compatibility model
        └─ Azure OpenAI image API

Storage: PostgreSQL (application data) / Azure Blob Storage (images)
External data: Korea Meteorological Administration (weather) / Naver (trends)
Deployment components: Azure VM / Docker / Caddy
```

The browser calls backend APIs; the backend integrates the required ML processing and image storage. Model inference and external generative image API calls serve different purposes. ML documentation includes systemd deployment and an optional Docker setup; not every component uses the same deployment method.

## 4. Technology stack

| Area | Technologies and purpose |
| --- | --- |
| Frontend (`frontend-dev` baseline) | React · TypeScript · Vite and custom CSS. TanStack Query for server data, Zustand for UI state. Includes Capacitor configuration |
| Backend | Java · Spring Boot, PostgreSQL access through Spring JDBC's JdbcClient. Separate closet and recommendation services |
| ML API | Python · FastAPI · PyTorch. FashionCLIP embeddings, U²-Net background removal, MLP and Linear classifiers and compatibility models |
| Generative images | Azure OpenAI image API for garment photo cleanup and virtual try-on |
| Data and infrastructure | PostgreSQL · Azure Blob Storage · Azure VM · Docker · Caddy |
| Automated checks and integrations | GitHub Actions workflows for FE, BE, and ML checks; KMA weather and Naver trend integrations |

## 5. AI/ML and evaluation

- **Pretrained models:** U²-Net removes backgrounds and FashionCLIP extracts garment embeddings. The team did not train these models from scratch.
- **Team-trained models:** Garment and attribute classifiers and an outfit compatibility model use embeddings. The [ML guide](ml/README.md) describes the roles of MLP and Linear models and optional weights.
- **Recommendations:** Candidate combinations are ranked using learned compatibility alongside preference, color, trend, and weather rules. Generative AI does not replace the entire recommendation pipeline.
- **Generative images:** Garment cleanup and virtual try-on use the Azure OpenAI image API, not a team-trained image generation model. Outputs are visual references, not guarantees of actual fit or sizing.
- **Evaluation:** Interpret results together with the dataset, split, model version, and baseline. Distinguish real photos used in training from independent evaluation photos, and real from synthetic data. Synthetic image results do not establish real-world wearing performance. Individual metrics in existing documents are not presented as overall service performance.

See the [model and dataset guide](ml/README.md) for usage conditions and redistribution restrictions. Available features may vary with optional weights and external API configuration.

## 6. Repository and development baseline

| Path | Purpose |
| --- | --- |
| [`frontend/`](frontend/) | Wardrobe, recommendations, calendar, and community user interface |
| [`backend/`](backend/) | `closet-service` and `recommendation-service` |
| [`ml/`](ml/) | Analysis, recommendation, and image processing APIs; training and evaluation tools |
| [`docs/`](docs/README.md) | Entry point for tracked design, API, and development documents |

`main` is the integration branch; `frontend-dev` is the frontend development baseline. Features and documentation may differ between branches, so read code and documentation from the same branch. For FE development, see the [README on `frontend-dev`](https://github.com/Hosoin/Clueless/blob/frontend-dev/frontend/README.md).

## 7. Getting started and documentation

Run the frontend, backend, and ML services independently. Before starting, prepare the required external service permissions, environment configuration, and model weights.

- FE: [FE guide on this branch](frontend/README.md) · [development guide on `frontend-dev`](https://github.com/Hosoin/Clueless/blob/frontend-dev/frontend/README.md).
- BE: [backend guide](backend/README.md) · [local setup](backend/docs/LOCAL_SETUP.md). Uses Java 21 JDK and the Gradle Wrapper.
- ML: [execution, weights, training, and evaluation](ml/README.md). Prepare Python, uv, and the required model weights.
- Integration and design: [documentation index](docs/README.md) · [BE–FE handoff](backend/docs/FE_API_HANDOFF.md) · [ML API contract](docs/ml-api/README.md).

Detailed linked guides are primarily in Korean.

## 8. Data, security, and licensing

- Never commit secrets, keys or tokens, actual connection details, or personal information. Exclude `.env` and `.env.*`; share only `.env.example` files without real secrets.
- Keep raw and processed data under each workspace's `data/raw/` and `data/processed/`, uploads under `uploads/`, and model weights under `weights/`, excluded from Git. Small shareable examples may live outside excluded paths only after checking licensing, privacy, and publication rights.
- Do not add raw QA screenshots, videos, logs, or UI hierarchies to Git.
- Review publication rights before committing to this public repository. Datasets and models have their own licenses and terms; do not assume blanket redistribution rights.
- **The repository-wide license is unspecified.** Individual model and dataset licenses do not grant permission to use the entire project.
