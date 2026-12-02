# Security Audit Skill — Google Antigravity Plugin Port

> **Attribution & Non-Endorsement (MIT License):**  
> This repository is a community fork of **[cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill)** (Copyright (c) 2025–2026 Cloudflare, Inc., MIT License), adapted to run natively as a first-class **Google Antigravity Plugin** on Windows, macOS, and Linux. Upstream methodology, schemas, attack-class modules, and `.cjs` validators remain intact for clean upstream merges. Not affiliated with or officially endorsed by Cloudflare, Inc.

---

## 🇬🇧 English Guide

### What Was Adapted for Google Antigravity?

1. **Native Antigravity Plugin Manifest ([`plugin.json`](./plugin.json) & [`assets/logo.svg`](./assets/logo.svg)):** Clone directly into `~/.gemini/config/plugins/security-audit` or register via `plugins.json` — toggleable live from Antigravity's **Customizations** UI.
2. **Windows + POSIX Validator Wrapper ([`skills/security-audit/scripts/antigravity-validate.cjs`](./skills/security-audit/scripts/antigravity-validate.cjs)):** Upstream `validate-findings.cjs` and `validate-coverage-ledger.cjs` require POSIX `O_NOFOLLOW | O_NONBLOCK` flags and fail via CLI on Windows. Our zero-dependency wrapper preserves POSIX CLI behavior on Linux/macOS and provides safe `lstatSync`/descriptor validation + Cloudflare's exact `validateDocument()` engine on Windows without modifying upstream `.cjs` files.
3. **Two Token-Smart Execution Gears ([`ANTIGRAVITY-WORKFLOW.md`](./skills/security-audit/ANTIGRAVITY-WORKFLOW.md)):**
   - **Gear 1 — Pre-Push / Branch Diff Gate (`quick` + `scoped`):** Audits only your branch diff (`git diff`) with sequential `invoke_subagent` isolation (1 Hunter -> 1 Verifier), giving high-signal adversarial validation at minimal token cost.
   - **Gear 2 — Milestone / Release Gate (`standard` / `deep`):** Full 6-phase audit with bounded concurrency (1–2 subagents at a time) so you never hit API rate limits.
4. **Graceful `PROJECT_MAP.md` & Sensitive-File Guard:** Automatically leverages `PROJECT_MAP.md` / `SECURITY.md` for surgical reads when present (and skips `.env`, `.db`, session folders, and local user data), falling back cleanly on standard repositories.

### Installation (30 Seconds)

#### Option A — Clone Directly as a Global Antigravity Plugin
```bash
git clone https://github.com/joao050/security-audit-skill.git ~/.gemini/config/plugins/security-audit
```

#### Option B — Register via `~/.gemini/config/plugins.json`
If cloned inside a shared folder (e.g., `~/antigravity-plugins/security-audit-skill`), point `plugins.json` to the parent folder `~/antigravity-plugins` (or symlink/copy into `~/.gemini/config/plugins/security-audit`).

---

## 🇧🇷 Guia em Português (pt-BR)

### O que este fork adapta para o Google Antigravity?

1. **Plugin Nativo do Antigravity (`plugin.json`):** Pronto para ativar/desativar na interface *Customizations* do Antigravity.
2. **Suporte Completo a Windows + Linux/macOS (`antigravity-validate.cjs`):** Os validadores originais da Cloudflare exigem flags POSIX (`O_NOFOLLOW`) indisponíveis no Windows via linha de comando. Nosso adaptador zero-dependency resolve isso no Windows usando o motor oficial `validateDocument()` da Cloudflare **sem alterar uma linha sequer dos arquivos `.cjs` originais** (evitando conflitos em futuros `git merge upstream/main`!).
3. **Duas Marchas Econômicas em Tokens (`invoke_subagent` Sequencial):**
   - **Marcha 1 — Modo Branch / Pré-Push (`quick` + `git diff`):** Audita apenas os arquivos alterados na branch atual com 1 *Hunter* seguido de 1 *Verifier* isolado (`finder_id !== verifier_id`). Rápido, econômico e cirúrgico.
   - **Marcha 2 — Modo Release / Fim de Onda (`standard` / `deep`):** Roda as 6 fases completas em fila controlada (1 a 2 subagentes por vez), protegendo sua cota de API.
4. **Detecção Condicional (`PROJECT_MAP.md` + Proteção de Segredos):** Se o projeto tiver `PROJECT_MAP.md` e regras em `GEMINI.md` / `.agent/rules/`, o auditor faz leitura cirúrgica e ignora `.env`, bancos `.db` e pastas de sessão automaticamente; se não tiver, funciona normalmente em qualquer repositório!

### Instalação Rápida
```bash
git clone https://github.com/joao050/security-audit-skill.git ~/.gemini/config/plugins/security-audit
```
