@AGENTS.md

## Claude Code specifics

- Live check: `node tests/serve.mjs . 8080 /3D-Portfolio/` after `node scripts/knowledge.mjs`,
  then open http://localhost:8080/3D-Portfolio/ (Playwright screenshots after the start button).
- If a fact is wrong or missing, report it for the knowledge base; do not patch it here.
