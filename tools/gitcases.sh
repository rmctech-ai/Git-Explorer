cd cloudops-infra && git init -q && git add README.md main.tf && git commit -qm "Initial infra"
echo 'output "bucket" {}' >> main.tf
git status
git diff
git add main.tf
git diff --staged
git status -s
git commit -m "Add bucket output"
git log --oneline
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm init
printf 'line1\nline2\nline3\nline4\nline5\nline6\nline7\nline8\nline9\nline10\n' > list.txt && git add list.txt && git commit -qm list
sed -i 's/line2/LINE2/; s/line9/LINE9/' list.txt
git diff
git diff --stat
git commit -am "Uppercase two lines"
git show --stat
git show HEAD~1 --stat
#---
cd cloudops-infra && git init -q && git add main.tf && git commit -qm one
git switch -c feature/logging
echo 'log_retention = 30' > logging.tf
git add logging.tf && git commit -m "Add logging config"
git branch
git switch main
ls
git merge feature/logging
git log --oneline --graph
git branch -d feature/logging
git branch
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm base
git switch -c feature
sed -i 's/replicas: 2/replicas: 3/' app/config.yaml && git commit -qam "Scale to 3"
git switch main
sed -i 's/log_level: info/log_level: debug/' app/config.yaml && git commit -qam "Debug logs"
git merge feature
git log --oneline --graph
cat app/config.yaml
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm base
git switch -c feature
sed -i 's/port: 8080/port: 9090/' app/config.yaml && git commit -qam "Port 9090"
git switch main
sed -i 's/port: 8080/port: 8443/' app/config.yaml && git commit -qam "Port 8443"
git merge feature
echo "rc=$?"
cat app/config.yaml
git status
printf 'app: cloudops-api\nport: 8443\nlog_level: info\nreplicas: 2\n' > app/config.yaml
git add app/config.yaml
git status
git commit -m "Merge feature: keep 8443"
git log --oneline
#---
cd cloudops-infra && git init -q && git add README.md && git commit -qm readme
echo "temp" > scratch.txt
echo "*.txt" > .gitignore
echo ".env" >> .gitignore
git status --short
git add .env
echo "rc=$?"
git check-ignore -v .env scratch.txt README.md
git add .gitignore && git commit -qm "Ignore secrets"
git status
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
echo "bad change" >> README.md
git restore README.md
git status -s
echo "staged change" >> README.md && git add README.md
git restore --staged README.md
git status -s
git commit -qam two
git reset --soft HEAD~1
git status -s
git reset HEAD~0 2>/dev/null; git reset
git status -s
git reset --hard
git status
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm "v1"
echo "v2" >> README.md && git commit -qam "v2"
echo "v3" >> README.md && git commit -qam "v3: broken"
git revert --no-edit HEAD
git log --oneline
cat README.md
git reset --hard HEAD~2
git log --oneline
git reflog
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
echo wip >> README.md
git stash
git status -s
git stash list
git stash pop
git status -s
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
git tag v1.0
git tag -a v1.1 -m "Release 1.1"
git tag
git show v1.1 | head -6
git log --oneline --decorate
#---
git init -q --bare remotes/infra.git
cd cloudops-infra && git init -q && git add -A && git commit -qm one
git remote add origin ~/remotes/infra.git
git remote -v
git push -u origin main
git status
echo more >> README.md && git commit -qam two
git status
git push
git branch -vv
cd ..
git clone remotes/infra.git infra-copy
cd infra-copy && git log --oneline && git branch -a
#---
git init -q --bare remotes/infra.git
cd cloudops-infra && git init -q && git add -A && git commit -qm one && git remote add origin ~/remotes/infra.git && git push -qu origin main
cd .. && git clone -q remotes/infra.git teammate && cd teammate
echo "teammate edit" >> README.md && git commit -qam "Teammate edit" && git push -q
cd ../cloudops-infra
echo "my edit" >> main.tf && git commit -qam "My edit"
git push
echo "rc=$?"
git pull
git log --oneline --graph
git push
#---
git init -q --bare remotes/infra.git
cd cloudops-infra && git init -q && git add -A && git commit -qm one && git remote add origin ~/remotes/infra.git && git push -qu origin main
cd .. && git clone -q remotes/infra.git teammate && cd teammate
echo "teammate edit" >> README.md && git commit -qam "Teammate edit" && git push -q
cd ../cloudops-infra
git fetch
git status
git pull
git log --oneline
#---
cd cloudops-infra && git init -q && git add main.tf && git commit -qm one
git mv main.tf infra.tf
git status
git commit -m "Rename main.tf"
git rm variables.tf 2>&1; git add variables.tf && git commit -qm vars && git rm variables.tf && git commit -qm "Remove vars"
git log --oneline --stat
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
git cat-file -t HEAD
git cat-file -p HEAD
git cat-file -p HEAD^{tree} 2>/dev/null || git cat-file -p HEAD:app
git rev-parse --short HEAD
git hash-object README.md
#---
cd cloudops-infra && git init -q
cat > .git/hooks/pre-commit <<'H'
#!/usr/bin/env bash
if git diff --cached | grep -qE "AKIA[0-9A-Z]{16}"; then
  echo "BLOCKED: AWS access key found in staged changes" >&2
  exit 1
fi
H
chmod +x .git/hooks/pre-commit
git add -A
git commit -m "Add everything"
echo "rc=$?"
git rm -q --cached .env && echo .env > .gitignore && git add .gitignore
git commit -m "Add infra without secrets"
git log --oneline
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
git switch -c f && echo a >> README.md && git commit -qam a && echo b >> README.md && git commit -qam b
git switch main && echo c >> main.tf && git commit -qam c
git switch f && git rebase main
git log --oneline
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
git switch -c hotfix && echo fix >> README.md && git commit -qam "Hotfix"
git switch main && git cherry-pick hotfix
git log --oneline
git log --format="%h %an %s"
git shortlog -sn
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
echo x >> README.md
git switch -c other
git status -s
git commit -qam x
git switch main
git status
git checkout HEAD~0 2>&1 | tail -1
git switch -
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
git switch -c dev && echo d >> README.md && git commit -qam d && git switch main
echo conflict >> README.md
git switch dev
echo "rc=$?"
git branch -d dev
git branch -D dev
#---
git status
cd cloudops-infra && git log
git init -q && git log
git commit -m nothing
git add nope.txt
git switch nope
