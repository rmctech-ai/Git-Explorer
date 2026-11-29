cd cloudops-infra && git init -q && git add -A && git commit -qm one
git switch -qc feature && echo "feat" > feature.txt && git add feature.txt && git commit -qm "Feature work"
git switch -q main && echo "main" >> README.md && git commit -qam "Main work"
git log --oneline --graph --all
git log --oneline --all
git merge --no-edit feature
git log
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
git switch -qc f && sed -i 's/port: 8080/port: 9090/' app/config.yaml && git commit -qam p9090
git switch -q main && sed -i 's/port: 8080/port: 7070/' app/config.yaml && git commit -qam p7070
git merge f
git status -s
git diff
git merge --abort
git status
cat app/config.yaml
#---
cd cloudops-infra && git init -q && git add README.md && git commit -qm "Add readme"
echo typo >> README.md && git add README.md
git commit --amend -m "Add README"
git log --oneline
git commit --amend --no-edit
git log --oneline
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
echo "new" > new.txt && git add new.txt
git diff --cached
git diff HEAD
git commit -qm two
git diff HEAD~1 HEAD --stat
git diff HEAD~1 --name-only
git log -p -1
git log --oneline -- README.md
git log --oneline -- new.txt
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
echo a >> README.md && git stash push -m "readme tweak"
echo b >> main.tf && git stash
git stash list
git stash show
git stash pop
git stash list
git stash drop
git stash list
git status -s
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
git branch dev && git branch qa
git branch -v
git branch -m qa test
git branch
git switch dev
git branch --show-current
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm "Add infra"
git rm --cached .env
echo ".env" > .gitignore
git add .gitignore
git status
git commit -m "Stop tracking .env"
git ls-files
git log --all --oneline -- .env
git show HEAD~1:.env | head -1
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
printf '*.log\n!keep.log\nbuild/\n' > .gitignore
mkdir build && touch build/out.bin debug.log keep.log
git status -s
#---
git init -q --bare remotes/infra.git
cd cloudops-infra && git init -q && git add -A && git commit -qm one && git remote add origin ~/remotes/infra.git && git push -qu origin main
git switch -qc feature/s3 && echo "s3" > s3.tf && git add s3.tf && git commit -qm "S3 module"
git push -u origin feature/s3
git tag v0.1 && git push origin v0.1
git branch -a
git log --oneline --decorate --all
git push origin --delete feature/s3
#---
git init -q --bare remotes/infra.git
cd cloudops-infra && git init -q && git add -A && git commit -qm one && git remote add origin ~/remotes/infra.git && git push -qu origin main
cd .. && git clone -q remotes/infra.git teammate && cd teammate && git switch -qc feature && echo t > t.txt && git add t.txt && git commit -qm teamfeat && git push -q -u origin feature
cd ../cloudops-infra && git fetch
git branch -a
git switch feature
git log --oneline
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
echo x >> README.md && git commit -qam two
git restore --source=HEAD~1 README.md
git status -s
git diff --stat
git checkout -- README.md
git status -s
#---
cd cloudops-infra && git init -q && git add -A && git commit -qm one
git log --format="%H"
git log --pretty=format:"%h | %an | %ad | %s"
echo
git log --format="%h %s%d" --decorate
git cat-file -p HEAD^{tree}
git cat-file -p HEAD:app/config.yaml
git ls-tree -r --name-only HEAD
