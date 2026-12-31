# Riftlynx: Project Knowledge Base & AI Handoff Document

This document serves as the core reference for the **Riftlynx** project. If you are a new AI agent or developer joining the project, read this file to understand the architecture, tech stack, and current state of the platform.

## 🎯 Project Overview
**Riftlynx** is a "Personal AI Brain" and comprehensive Finance Intelligence Platform. It continuously ingests global market data (Crypto, Equities, Macro-economics), uses LLMs to enrich and analyze that data, finds hidden cross-sector correlations via vector embeddings, and provides a natural language chat interface to query the intelligence.

## 🛠️ Tech Stack
- **Frontend**: Next.js 14 (App Router), React, TailwindCSS, TypeScript.
- **Backend**: Next.js API Routes.
- **Database**: Supabase (PostgreSQL with `pgvector`).
- **AI Models**: OpenRouter API (Primary model: `deepseek/deepseek-chat` / DeepSeek V4 Flash).
- **Background Jobs**: Node.js script (`vps-runner.js`) running on PM2.

## 🏗️ Core Architecture & Data Flow

1. **Ingestion Layer (`/api/ingest/*`)**: 
   - A background runner (`scripts/vps-runner.js`) pings various Next.js ingest routes on a schedule.
   - Fetches data from RSS feeds (Crypto, Equities, India Economy) and the FRED API (Interest Rates, CPI, Forex, Global Indices).
   - Data is stored in the `raw_events` table.

2. **Enrichment Layer (`/api/enrich`)**:
   - New raw events are sent to DeepSeek. The AI extracts a summary, identifies affected tickers, determines the sector, and scores sentiment (-1.0 to 1.0).
   - Results are stored in the `enriched_events` table along with a generated **vector embedding** of the summary.

3. **Signal Generation (`/api/signals`)**:
   - The system compares new enriched events against historical events using cosine similarity (via the `match_enriched_events` Postgres RPC).
   - Highly correlated events across different sectors are combined to generate actionable trading signals.

4. **"Ask AI" Chat Interface (`/api/chat` & `components/ChatWindow.tsx`)**:
   - A conversational AI interface where users can ask questions about the market.
   - The query is embedded and searched against the `enriched_events` vector database (RAG). The LLM synthesizes an answer citing specific data points.

5. **Dynamic Watchlist (`/api/watchlist`)**:
   - Users can track specific tickers. The dashboard automatically filters the global signal feed to only show alerts affecting the user's watchlis.

6. **Analytics Dashboard (`app/analytics/page.tsx`)**:
   - Tracks system intelligence metrics: AI signal win rates, 30-day sector sentiment gauges, and cross-sector correlation frequency.

## 📂 Key File Structure
- `app/page.tsx`: The main intelligence dashboard (Live Feed, Signals, Watchlist).
- `app/analytics/page.tsx`: The platform analytics and metrics dashboard.
- `components/ChatWindow.tsx`: The reusable AI Chat interface component.
- `app/api/ingest/*/route.ts`: Ingestion endpoints for different market sectors.
- `app/api/chat/route.ts`: Core RAG logic for the AI chat.
- `scripts/vps-runner.js`: The standalone Node.js cron script that drives ingestion/enrichment.
- `supabase/migrations/`: Contains all SQL schemas (raw events, enriched events, chat history, watchlist).

## 🚀 Current State & Recent Upgrades
- The platform recently completed a massive upgrade (Phases 1-4) to become a full "AI Brain".
- Macro-economic tracking (FRED) and India-specific RSS feeds are fully integrated.
- The Chat UI was successfully extracted into `ChatWindow.tsx` for easy reuse.
- The platform is fully functional. The `vps-runner.js` script must be running in the background to keep the database updated with live data.

---
*Note to AI: When assisting the user with Riftlynx, always assume the architecture described above is active. Ensure any new features respect the Supabase pgvector schema and the OpenRouter/DeepSeek integration patterns.*
