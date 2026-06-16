# Plan: Fix n8n "file is not writable" on the Write-to-Disk nodes

## Context

Running the workflow fails at **Write records.json** with:
`The file "/data/output/records.json" is not writable.` No output file has ever been produced;
only `.gitkeep` placeholders exist.

**This is not an OS permission problem.** Diagnostics confirmed:
- `/data/output` is owned by the container user (`node`, UID 1000) with mode `755`, and
  `test -w /data/output` inside the container returns **WRITABLE**.
- The host repo dir `./output` is `1000:1000`, matching the container UID. Mount is `ext4 rw`.
- The target file does not exist (`fs.access` → `ENOENT`, not `EACCES`).

The real cause is an **n8n 2.0 breaking change**. `docker-compose.yml` pins
`image: n8nio/n8n:2.25.7`. In n8n 2.0 the env var
`N8N_RESTRICT_FILE_ACCESS_TO` **defaults to `~/.n8n-files`** (`/home/node/.n8n-files`),
sandboxing the *Read/Write Files from Disk* node to that single directory. Any write outside it —
including everything under `/data/output` — is rejected with "is not writable." Confirmed by
grepping the installed code in the container: n8n 2.25.7 reads `N8N_RESTRICT_FILE_ACCESS_TO`
(6 refs) and `N8N_BLOCK_FILE_ACCESS_TO_N8N_FILES` (5 refs); there is no `N8N_FILESYSTEM_ALLOW_*`
variable in this version.

Intended outcome: the workflow writes `/data/output/records.json` back to the host repo.
Webhook-originated runs do not write to disk; they surface in n8n Executions and optionally via
Webhook.site.

## Change

**`docker-compose.yml`** — add the allowlist env var to the `n8n` service `environment:` block
(semicolon-separated; an allowed directory also permits its subdirectories):

```yaml
    environment:
      - GENERIC_TIMEZONE=UTC
      - N8N_RUNNERS_ENABLED=true
      - N8N_RESTRICT_FILE_ACCESS_TO=/data/output   # n8n 2.0 sandboxes Read/Write Files to ~/.n8n-files by default; re-allow our bind-mounted output dir
```

Scope it to `/data/output` (not all of `/data`) to keep the sandbox tight — consistent with the
project's least-privilege security convention. Leave `N8N_BLOCK_FILE_ACCESS_TO_N8N_FILES` at its
secure default (it only guards n8n's own config/secrets, not our mount).

### Recommended companion change (reproducibility)
Pin the image so this regression can't silently reappear on a future `latest`:
`image: n8nio/n8n:2.25.7` (or another known-good 2.x tag). The existing compose comment already
advises pinning — this realizes it.

### Docs
- **`README.md`** — in the run/setup steps (and/or a short Troubleshooting note), document that
  the compose file sets `N8N_RESTRICT_FILE_ACCESS_TO=/data/output`, and that n8n 2.x blocks file
  writes outside it. One or two sentences so a fresh `docker compose up` works out of the box.

## Out of scope
- No change to the workflow JSON, the write-node paths, prompts, or `src/`.
- No host-side `chown`/`chmod` (permissions are already correct).

## Verification
1. Apply + restart so the new env is picked up:
   `docker compose up -d --force-recreate` (or `docker compose down && docker compose up -d`).
2. Confirm the var is live: `docker exec arcvault-n8n sh -c 'echo $N8N_RESTRICT_FILE_ACCESS_TO'`
   → `/data/output`.
3. In the n8n UI, re-run the workflow (Execute Workflow). The **Write records.json** node should
   go green (no "not writable").
4. On the host, confirm the file now exists and is valid:
   - `ls -la output/records.json` → `records.json` present, owned `1000:1000`.
   - `jq . output/records.json` → parses; after a current full seeded run, contains 20 triaged records.
5. Re-run once more to confirm `records.json` is **overwritten** cleanly (fixed filename).
