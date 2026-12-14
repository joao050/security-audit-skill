# Security Audit Skill — Google Antigravity Plugin Port

> **Attribution & Non-Endorsement (MIT License):**  
> This repository is a community fork of **[cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill)** (Copyright (c) 2025–2026 Cloudflare, Inc., MIT License), adapted to run natively as a first-class **Google Antigravity Plugin** on Windows, macOS, and Linux. Upstream methodology, scripted review tools (`advise.cjs`, `diff-review/`, `unit-review/`, `deps/`), schemas, attack-class modules, and `.cjs` validators remain intact for clean upstream merges. Not affiliated with or officially endorsed by Cloudflare, Inc.

---

## 🇬🇧 English Guide

### What Was Adapted for Google Antigravity?

1. **Native Antigravity Plugin Manifest ([`plugin.json`](./plugin.json) & [`assets/logo.svg`](./assets/logo.svg)):** Clone directly into `~/.gemini/config/plugins/security-audit` or register via `plugins.json` — toggleable live from Antigravity's **Customizations** UI.
2. **Windows + POSIX Validator Parity ([`skills/security-audit/scripts/antigravity-validate.cjs`](./skills/security-audit/scripts/antigravity-validate.cjs)):** Zero-dependency wrapper providing deterministic Win32/POSIX parity (including reserved Windows device checks, artifact checks, and skill block cross-checks) around Cloudflare's official `validate-findings.cjs` and `validate-coverage-ledger.cjs` without altering upstream `.cjs` files.
3. **Token-Smart Execution Gears Across `Diff review`, `Unit review` & `Six-phase audit` ([`ANTIGRAVITY-WORKFLOW.md`](./skills/security-audit/ANTIGRAVITY-WORKFLOW.md) & [`antigravity-subagent-contract.md`](./skills/security-audit/references/antigravity-subagent-contract.md)):**
   - **Pre-Audit Context Check:** Recommends `/compact` (or a clean session) before launching full **Gear 2** audits after long coding sessions.
   - **Native Delegation & Sandbox-Visible `$OUT`:** Replaces external CLI spawning (`delegate/run-agents.cjs`) and 4–10x parallel bursts with controlled `invoke_subagent` queues (`TypeName: "research"` for read-only packets/verifiers, lean `audit-sandbox-worker` via `define_subagent` with `BypassSandbox: false` for *Six-phase* sandbox checks), placing `$OUT` under `<Artifact Directory Path>` so subagents read packets cleanly without pasting 30 KB prompts, and enforcing *Emit Once, Zero Echo* output discipline.
   - **Gear 1 — Pre-Push / Branch Diff Gate:** Defaults to ultra-lean **Diff review** (`diff-review/build-packet.cjs` + 1 in-session read-only pass + `gate.cjs`, 0 subagents on clean changes; diff-scoped `quick` *Six-phase* available when local PoC reproduction is requested).
   - **Gear 2 — Milestone / Release Gate (`Gear 2-Compact` `< 3,000 LOC` & `Gear 2-Full` `>= 3,000 LOC`):** Adapts both **Unit review** (excluding non-target workspace docs via `--exclude`, gating optional multi-agent passes, sequential 1–2 reviewer queue) and **Six-phase audit** (consolidated Phase 3+5 checks in `Gear 2-Compact`; `Model: "flash"` for Phase 5 mechanical record verifiers in `Gear 2-Full`) to prevent `HTTP 429` bursts and quota waste.
4. **Graceful `PROJECT_MAP.md` & Sensitive-File Guard:** Automatically leverages `THREAT-MODEL.md`, `PROJECT_MAP.md`, and `SECURITY.md` when present, skips `.env`, `.db`, session folders, and local user data dumps, and falls back cleanly on standard repositories.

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

1. **Plugin Nativo do Antigravity ([`plugin.json`](./plugin.json)):** Pronto para ativar/desativar na interface *Customizations* do Antigravity.
2. **Paridade Completa Windows + Linux/macOS ([`antigravity-validate.cjs`](./skills/security-audit/scripts/antigravity-validate.cjs)):** Adaptador zero-dependency que garante paridade determinística entre Windows e POSIX sobre os validadores oficiais `validate-findings.cjs` e `validate-coverage-ledger.cjs` da Cloudflare **sem alterar uma linha sequer dos arquivos `.cjs` originais** (evitando conflitos em futuros `git merge upstream/main`).
3. **Marchas Econômicas em Tokens para `Diff review`, `Unit review` e `Six-phase audit` ([`ANTIGRAVITY-WORKFLOW.md`](./skills/security-audit/ANTIGRAVITY-WORKFLOW.md) & [`antigravity-subagent-contract.md`](./skills/security-audit/references/antigravity-subagent-contract.md)):**
   - **Check Pré-Auditoria (`/compact`):** Recomenda `/compact` (ou sessão limpa) antes de rodar auditorias completas após sessões longas de código.
   - **Delegação Nativa & `$OUT` Legível no Sandbox:** Bloqueia o spawn de CLIs externos (`delegate/run-agents.cjs`) e rajadas paralelas de 4–10 agentes que causam `HTTP 429`, usando `invoke_subagent` (`TypeName: "research"` para leitura de pacotes por caminho em `<Artifact Directory Path>` sem duplicar prompt, e `audit-sandbox-worker` enxuto via `define_subagent` com `BypassSandbox: false` apenas quando há reprodução local em sandbox), além da disciplina *Emit Once, Zero Echo* (lotes de 3–4 unidades por Hunter, retorno JSON único).
   - **Marcha 1 — Modo Branch / Pré-Push (Zero Fan-Out por Padrão):** Usa o novo **Diff review** (`diff-review/build-packet.cjs` + 1 passe read-only na sessão + `gate.cjs`, **0 subagentes** em diffs limpos, ou `quick` *Six-phase* quando reprodução local for pedida).
   - **Marcha 2 — Modo Release Adaptativo (`Gear 2-Compact` `< 3.000 LOC` & `Gear 2-Full` `>= 3.000 LOC`):** Governa tanto o **Unit review** (excluindo markdowns de gestão como `PROJECT_TASKS.md`/`PROJECT_MAP.md` via `--exclude`, barrando passes extras desnecessários em projetos compactos e despachando 1–2 revisores por vez) quanto o **Six-phase audit** (`Model: "flash"` na Fase 5 em projetos grandes).
4. **Detecção Condicional (`PROJECT_MAP.md` + Proteção de Segredos):** Aproveita `THREAT-MODEL.md` e `PROJECT_MAP.md` para leitura cirúrgica quando presentes e ignora `.env`, bancos `.db` e pastas de sessão automaticamente.

### Instalação Rápida
```bash
git clone https://github.com/joao050/security-audit-skill.git ~/.gemini/config/plugins/security-audit
```
