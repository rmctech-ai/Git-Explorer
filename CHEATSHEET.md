# Git Cheat Sheet

_Auto-generated from the Git Explorer lessons. One master memory hook + the key commands per lesson._

## 01 · Meet Git

> ★ "Git = save points for your whole project, with notes on who and why."

| Command | What it does |
|---|---|
| `git config --global user.name "N"` | set your name |
| `git config --global user.email "e"` | set your email |
| `git init` | start a repo here |
| `git status · git status -s` | what changed? |
| `git add FILE` | stage a file |
| `git commit -m "msg"` | save a snapshot |
| `git log --oneline` | list commits |

**Memory hooks:**

- **Why version control?**: "A commit is a save point with a note."
- **Tell Git who you are**: "Name, email, main: configure once."
- **Create a repository**: "git init once, in the project's top folder."
- **git status: your best friend**: "Lost? git status."
- **Your first commit**: "add picks, commit saves."

## 02 · Add, Commit & the Staging Area

> ★ "Edit → add (stage) → commit. Three areas, two moves."

| Command | What it does |
|---|---|
| `git add FILE · git add .` | stage |
| `git commit -m "msg"` | commit staged |
| `git commit -am "msg"` | stage tracked + commit |
| `git diff` | unstaged changes |
| `git diff --staged` | what will be committed |
| `git restore --staged F` | unstage |
| `git restore F` | discard edits (!) |

**Memory hooks:**

- **Modified vs staged**: "Not staged = Git noticed. Staged = Git will save it."
- **git diff: see the change**: "diff = unstaged. diff --staged = about to commit."
- **Commit what you staged**: "Only staged changes get committed."
- **Add many files**: "git add . then READ git status."
- **Unstage and discard**: "--staged unstages. Plain restore discards."

## 03 · Reading History

> ★ "log lists, show opens, diff compares. HEAD~1 = one step back."

| Command | What it does |
|---|---|
| `git log --oneline -n 5` | recent commits |
| `git log --author=raul --grep=fix` | filter |
| `git show [C]` | open a commit |
| `git show C:path` | old file version |
| `git diff A B [--stat]` | compare commits |
| `git log -- FILE` | file history |
| `git log --format="%h %an %s"` | custom report |
| `HEAD · HEAD~1 · HEAD~2` | relative names |

**Memory hooks:**

- **git log**: "git log --oneline: history at a glance."
- **Commit IDs are hashes**: "Change anything, the hash changes."
- **git show**: "git show COMMIT = what that commit did."
- **Compare commits**: "diff OLD NEW: what changed in between."
- **Custom log formats**: "%h hash, %an author, %s subject."

## 04 · Inside .git

> ★ "Blob = file, tree = folder, commit = tree + parent + message, branch = pointer."

| Command | What it does |
|---|---|
| `cat .git/HEAD` | current branch ref |
| `git rev-parse HEAD` | full hash |
| `git cat-file -t / -p OBJ` | type / contents |
| `git cat-file -p HEAD^{tree}` | top-level tree |
| `git ls-tree -r HEAD` | all files in snapshot |
| `git hash-object FILE` | blob hash of a file |
| `git show C:path` | old version of a file |

**Memory hooks:**

- **HEAD and refs are just files**: "A branch is a file with a hash."
- **The commit object**: "commit = tree + parent + who + when + why."
- **Trees and blobs**: "Names live in trees; content lives in blobs."
- **Same content, same hash**: "Content decides the name."
- **Why this matters**: "Deleted today ≠ gone from history."

## 05 · Branches

> ★ "Branch = pointer. switch = move HEAD. main stays deployable."

| Command | What it does |
|---|---|
| `git branch` | list |
| `git branch NAME` | create (stay) |
| `git switch NAME` | move to branch |
| `git switch -c NAME` | create + move |
| `git log --oneline --all` | all branches |
| `git branch -d / -D NAME` | delete / force |
| `git branch -m OLD NEW` | rename |

**Memory hooks:**

- **List and create branches**: "git branch NAME creates; you don't move."
- **Switch branches**: "Commits move the branch HEAD points to."
- **Files change when you switch**: "Switch = your folder becomes that branch."
- **Uncommitted changes and switching**: "Commit or stash before you switch."
- **Delete and rename branches**: "-d is safe, -D is final."

## 06 · Merging

> ★ "Nothing new on main? fast-forward. Both moved? merge commit."

| Command | What it does |
|---|---|
| `git merge B` | merge B into current |
| `git merge --no-edit B` | keep default message |
| `git merge --no-ff B` | always merge commit |
| `git merge --ff-only B` | only fast-forward |
| `git log --oneline --graph --all` | see structure |
| `git branch --merged` | merged branches |
| `git branch -d B` | delete after merge |

**Memory hooks:**

- **Fast-forward merge**: "Fast-forward = slide the pointer."
- **Three-way merge**: "Ancestor + ours + theirs = three-way merge."
- **Reading the graph**: "* commit, | line, |\ split, |/ join."
- **Always a merge commit: --no-ff**: "--no-ff = always record the merge."
- **After the merge**: "Merged? delete the branch."

## 07 · Merge Conflicts

> ★ "Same lines, different changes → you decide."

| Command | What it does |
|---|---|
| `git status` | see unmerged paths |
| `<<<<<<< HEAD … ======= … >>>>>>> B` | ours / theirs |
| `edit → git add F → git commit` | resolve |
| `git merge --abort` | back out |
| `grep -rn "<<<<<<<" .` | leftover markers? |
| `git log main..B` | what B adds |
| `git diff main B` | preview changes |

**Memory hooks:**

- **A conflict happens**: "CONFLICT = Git needs a human."
- **Read the conflict**: ">>"
- **Resolve and commit**: "Fix file, remove markers, add, commit."
- **Abort a merge**: "Confused? git merge --abort."
- **Fewer conflicts**: "Short branches, small commits, merge often."

## 08 · Undo: amend, reset, revert

> ★ "Not pushed? amend/reset. Already shared? revert."

| Command | What it does |
|---|---|
| `git commit --amend [-m \| --no-edit]` | fix last commit |
| `git reset --soft HEAD~1` | un-commit, keep staged |
| `git reset HEAD~1` | un-commit, keep unstaged |
| `git reset --hard [C]` | discard (!) |
| `git revert --no-edit C` | safe rollback |
| `git restore F · --staged F` | discard edit · unstage |

**Memory hooks:**

- **Fix the last commit: --amend**: "--amend replaces the last, unpushed commit."
- **reset --soft and --mixed**: "soft = staged, mixed = unstaged, both keep work."
- **reset --hard**: "--hard = files too. Think twice."
- **revert: undo safely in shared history**: "revert adds, it never erases."
- **Choosing the right undo**: "Private history: rewrite it. Shared history: revert it."

## 09 · .gitignore & What Not to Commit

> ★ "If it's secret or generated, ignore it before the first commit."

| Command | What it does |
|---|---|
| `echo ".env" >> .gitignore` | ignore a file |
| `*.log · build/ · !keep.log` | patterns |
| `git check-ignore -v F` | why ignored? |
| `git rm --cached F` | untrack, keep file |
| `.env.example` | commit placeholders |
| `git add -f F` | force-add ignored (rare) |

**Memory hooks:**

- **The danger: git add .**: "git add . adds EVERYTHING not ignored."
- **Write a .gitignore**: "name, *.ext, folder/, !exception."
- **Check what is ignored**: "check-ignore -v explains the rule."
- **Already tracked? git rm --cached**: "rm --cached = untrack, keep the file."
- **Where secrets should live**: "Commit the shape (.env.example), never the values."

## 10 · Remotes: push & clone

> ★ "origin = the shared copy. push sends, clone copies."

| Command | What it does |
|---|---|
| `git remote add origin URL` | add remote |
| `git remote -v` | list remotes |
| `git push -u origin main` | first push |
| `git push` | later pushes |
| `git clone URL [dir]` | copy a repo |
| `git branch -a · -vv` | remote branches · tracking |
| `git push origin --delete B` | delete remote branch |

**Memory hooks:**

- **Add a remote**: "origin is just a nickname for a URL."
- **First push: -u**: "push -u once; then just push."
- **Ahead of origin**: "Commit is local. Push makes it shared."
- **Clone a repository**: "clone = full history + origin set up."
- **Push branches and tags**: "Push the branch, then open a PR."

## 11 · Fetch, Pull & Rejected Pushes

> ★ "Rejected push? pull, then push. Never force on shared branches."

| Command | What it does |
|---|---|
| `git fetch` | download only |
| `git status` | ahead / behind |
| `git log main..origin/main` | what is new |
| `git pull` | fetch + merge |
| `git pull --rebase` | fetch + rebase |
| `rejected → git pull → git push` | fix rejected push |
| `git push --force-with-lease` | safer force (own branch) |

**Memory hooks:**

- **git fetch**: "fetch = look, don't touch."
- **git pull (fast-forward)**: "Start the day with git pull."
- **Rejected push**: "Rejected = someone pushed first."
- **Pull, merge, push**: "pull → (resolve) → test → push."
- **Why not --force?**: "--force on main = deleting a teammate's work."

## 12 · Rebase & Cherry-pick

> ★ "Rebase = move my commits to the tip. Cherry-pick = copy one commit."

| Command | What it does |
|---|---|
| `git rebase main` | replay branch on main |
| `git rebase --abort / --continue` | stop / go on |
| `git pull --rebase` | sync without merge commits |
| `git cherry-pick C` | copy one commit |
| `git push --force-with-lease` | after rebasing own branch |
| `merge = truth · rebase = tidy` | choose per team |

**Memory hooks:**

- **Rebase onto main**: "git rebase main = my commits, replayed on today's main."
- **Then a fast-forward merge**: "rebase, then fast-forward = straight line."
- **The golden rule of rebasing**: "Rebase private work, merge public work."
- **Cherry-pick a commit**: "cherry-pick = copy just that commit here."
- **Merge or rebase?**: "Merge for truth, rebase for tidiness."

## 13 · Stash & Tags

> ★ "Stash = pause button. Tag = bookmark that never moves."

| Command | What it does |
|---|---|
| `git stash [-u]` | shelve changes |
| `git stash push -m "msg"` | named stash |
| `git stash list · pop · apply · drop` | manage shelf |
| `git tag -a v1.0.0 -m "msg"` | annotated release tag |
| `git tag -n` | list with messages |
| `git push origin v1.0.0 · --tags` | publish tags |

**Memory hooks:**

- **git stash**: "Interrupted? git stash."
- **Fix, then pop**: "pop = apply + drop."
- **Lightweight vs annotated tags**: "Releases get annotated tags: git tag -a vX.Y.Z -m."
- **Semantic versioning**: "Breaking.Feature.Fix."
- **Push tags**: "git push origin vX.Y.Z to publish a release."

## 14 · Reflog & Recovery

> ★ "Lost a commit? git reflog. It's almost always still there."

| Command | What it does |
|---|---|
| `git reflog` | HEAD history |
| `HEAD@{n}` | n moves ago |
| `git reset --hard HEAD@{1}` | undo last move |
| `git branch rescue SHA` | save a lost commit |
| `git branch -D B → (was SHA)` | note the tip |
| `commit/stash often` | uncommitted = no net |

**Memory hooks:**

- **The mistake**: "Missing from log ≠ deleted."
- **Read the reflog**: "HEAD@{1} = where I was one move ago."
- **Recover the commits**: "git reset --hard HEAD@{1} undoes the last move."
- **Recover a deleted branch**: "(was SHA) → git branch NAME SHA."
- **Limits of the safety net**: "Uncommitted work has no safety net."

## 15 · Git Security

> ★ "Prevent, verify, control, respond."

| Command | What it does |
|---|---|
| `git log -- FILE` | history of a file |
| `git show REV:FILE` | old file content |
| `rotate key → filter-repo` | leak response order |
| `.git/hooks/pre-commit + chmod +x` | local guard |
| `commit.gpgsign true` | sign commits |
| `branch protection + OIDC` | server-side control |

**Memory hooks:**

- **Secrets live on in history**: "Once pushed, assume it's public forever."
- **Respond: rotate, then clean**: "Rotate first. Rewrite history second."
- **Prevent: a pre-commit hook**: "Hook exits 1 → no commit."
- **Verify: who really committed?**: "Name and email can be faked. Signatures can't."
- **Control: protect main, deploy with OIDC**: "Client hooks help; server rules enforce."

## 16 · Capstone: Team Release Workflow

> ★ "pull → branch → commit → push → PR → merge → tag → deploy."

| Command | What it does |
|---|---|
| `git switch main && git pull` | sync |
| `git switch -c feature/x` | branch |
| `git push -u origin feature/x` | share for PR |
| `git merge --no-ff --no-edit feature/x` | PR-style merge |
| `git branch -d · push origin --delete` | clean up |
| `git tag -a v1.0.0 -m · git push origin v1.0.0` | release |

**Memory hooks:**

- **Start from fresh main**: "Fresh main, new branch."
- **Small, clear commits**: "One idea per commit."
- **Push the branch for review**: "No review, no merge."
- **Merge like a PR**: "Merge, then delete the branch."
- **Tag and release**: "Tag = deploy button with a version number."

