# 🌿 Git Explorer: Git for Cloud, DevOps & Security

An interactive, step-by-step **Git** course for people heading into **Cloud Engineering, AI Automation and Cloud Security**. You work as `raul` on `cloudops-infra`, the Terraform + config repo of CloudOps PH (the same fictional company as SQL and Bash Explorer). Your teammate Ana pushes too, so you meet rejected pushes, merge conflicts and the reflog the way real teams do. The course ends with a **team release workflow** capstone: feature branch → review → merge → tag → CI/CD.

Every lesson has an **animated diagram** (live commit graphs with branch, tag, HEAD and remote labels), a **terminal view** that types real commands with their real output, an **execution-flow log**, **analogies**, **memory hooks**, **trigger words**, a **quiz** with "why not the others" explanations, and a **challenge you solve by writing Git commands**.

> Created by **Raul** ([@rmctech-ai](https://github.com/rmctech-ai)) · on the path to Cloud Security.
> Part of the Explorer series on the [Cloud Learning Hub](https://rmctech-ai.github.io/).
> Topic order follows Boot.dev's Git material, extended with team, security and cloud lessons. All text and examples are original.

![Commit graph diagram](docs/screenshots/graph.png)

---

## 📘 HOW IT WORKS

**Where it fits:** Cloud Engineer lane, step 3 of the [post-CCP study roadmap](https://rmctech-ai.github.io/roadmap.html).

| | |
|---|---|
| **The lab** | **Playground**: Git and Bash in the browser. `cloudops-infra` starts as a plain folder; the remote is a bare repo at `~/remotes/cloudops-infra.git`, like the one GitHub stores. |
| **What you type** | Git and shell commands in a script, then RUN. |
| **Course tip** | Run `git log --oneline --graph --all` after every step. Practise merge conflicts until they feel boring. |
| **Then do it for real** | Use branches and pull requests on every portfolio repo from now on. |

Everything runs in your browser. Nothing touches a real AWS account, so break things freely.

**The study loop (60–90 min per lesson)**

1. Read the overview and the "why" (5 min). Say where you'd use it at work.
2. Walk the 5 steps with the **Diagram** tab open (20 min). Write down each Memory Hook.
3. Retype the commands or code in the lab. Don't copy-paste (15 min).
4. Take the quiz (5 min). Reread the step behind every wrong answer.
5. Do the ⚑ challenge **without the hint** (15–30 min). Hint only after 15 minutes stuck.
6. Log it (5 min): one line in your learning log with what you built and what surprised you.

Progress and XP live in this browser's local storage, so study on one browser profile. Sunday: reread the Cheat Sheet and redo one old challenge with no hints.

---

## ▶ Run it

No build step. Plain HTML/CSS/JS.

```bash
python3 -m http.server 8000     # then open http://localhost:8000
```

Live: **https://rmctech-ai.github.io/Git-Explorer/**

**The Playground runs Git and Bash entirely in your browser.** Every RUN starts from a fresh copy of raul's home folder (the `cloudops-infra` project, not a repo yet), so nothing can break. A "remote" is a bare repo at `~/remotes/cloudops-infra.git`, exactly what GitHub stores, and `ana-laptop` is a second clone for teamwork scenarios. **TRY THIS EXAMPLE** loads any lesson example together with the quiet setup commands that recreate that lesson's repo, so you get the exact same commit hashes as the lesson.

What the Git simulator supports: `init config status add rm mv commit (--amend) log (--oneline --graph --all --stat -p --format …) show diff (--staged --stat, conflicts) branch switch checkout restore reset merge (ff, 3-way, conflicts, --abort, --no-ff) revert cherry-pick rebase stash tag describe reflog remote clone fetch pull push (rejections, -u, --delete, tags) blame shortlog cat-file ls-tree hash-object rev-parse ls-files check-ignore`, `HEAD~n`, `HEAD@{n}`, `rev:path`, `git -c key=value`, and **hooks** (a real `pre-commit` script that blocks AWS keys). Objects use real SHA-1 hashing, so hashes match real Git.

---

## 📚 The 16 lessons

| # | Lesson | Group | Challenge |
|---|---|---|---|
| 01 | Meet Git: version control, repos, `git init`, `git config` | Basics | First repo, commit only the README |
| 02 | Add, Commit & the Staging Area | Basics | Stage only the config change |
| 03 | Reading History: `log`, `show`, `diff`, `HEAD~1` | Basics | Custom log report for main.tf |
| 04 | Inside .git: blobs, trees, commits, refs | Basics | `cat-file` and `HEAD~1:path` |
| 05 | Branches: `branch`, `switch`, HEAD | Branching | Fix branch for the port |
| 06 | Merging: fast-forward, 3-way, `--graph`, `--no-ff` | Branching | Merge two moved branches |
| 07 | Merge Conflicts: markers, resolve, `--abort` | Branching | Resolve the port conflict (keep theirs) |
| 08 | Undo: `amend`, `restore`, `reset`, `revert` | Undo | Revert a pushed bad commit |
| 09 | .gitignore & What Not to Commit: `rm --cached`, `.env.example` | Teamwork | Ignore secrets and logs |
| 10 | Remotes: `remote add`, `push -u`, `clone`, tracking | Teamwork | Publish to origin |
| 11 | Fetch, Pull & Rejected Pushes, `--force-with-lease` | Teamwork | Fix a rejected push |
| 12 | Rebase & Cherry-pick, the golden rule | Branching | Linear history |
| 13 | Stash & Tags: SemVer releases, pushing tags | Undo | Stash, tag v1.0.0, pop |
| 14 | Reflog & Recovery: `HEAD@{n}`, deleted branches | Undo | Recover a bad reset |
| 15 | Git Security: secrets in history, pre-commit hooks, signed commits, branch protection, OIDC | Security | AKIA-blocking hook |
| 16 | Capstone: Team Release Workflow (GitHub Flow → tag → CI/CD) | Cloud | Branch, merge, tag, push |

80 steps · 64 quiz questions · 16 challenges.

![Playground](docs/screenshots/playground.png)

---

## ✅ Checked against real Git

The simulator is tested **differentially**: every example and every challenge solution runs both in the simulator and in **real git 2.43 + GNU bash 5.2** on an identical copy of the practice files, with a fixed clock (the CCP exam morning, 2026-12-15 09:00 +08:00, one minute per git command), and the outputs, commit hashes and exit codes must match exactly. The outputs you see in the lessons are the real-Git outputs.

```bash
node tools/verify.js                        # 110 lesson examples + 16 challenges: real git vs simulator
node tools/difftest.js tools/gitcases.sh    # extra Git scenario scripts (also tools/gitcases2.sh)
node tools/validate.js                      # lesson data structure checks
node tools/build-cheatsheet.js              # regenerate CHEATSHEET.md
node tools/sim.js 'cd cloudops-infra && git init && git status'
```

The practice world lives in [`js/seed.js`](js/seed.js); the Git simulator in [`js/git.js`](js/git.js), on top of the Bash simulator from Bash Explorer (`js/bashcore.js`, `js/bash.js`, `js/cmds.js`). The example AWS key in `.env` is AWS's documentation key (`AKIAIOSFODNN7EXAMPLE`), not a real credential.

## ☁️ Why Git for a cloud/security career

Infrastructure as Code, Kubernetes manifests, CI/CD pipelines, n8n workflow exports and AI agent prompts all live in Git. The security lessons map to real controls: secret scanning and push protection, pre-commit hooks, signed commits, branch protection and CODEOWNERS, and **OIDC** so GitHub Actions deploys to AWS with short-lived role credentials instead of stored keys. Next in the series: **CI/CD Explorer**.

## 🧠 Study tools

Cheat sheet ([CHEATSHEET.md](CHEATSHEET.md)) · spaced-repetition Review deck (shared with all Explorer courses) · Flashcards · XP and levels · dark theme by default, light theme toggle.

![Terminal view](docs/screenshots/terminal.png)

## License

MIT © 2026 Raul (rmctech-ai)
