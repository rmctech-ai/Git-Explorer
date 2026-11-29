/* Git Explorer — the practice world: raul's home folder with the cloudops-infra project (not a Git repo yet).
   Every RUN starts from a fresh copy of this, so nothing you do can break it. */
(function (root) {
  'use strict';
  const auth = [
    'Dec 15 08:01:12 cloudops sshd[1021]: Accepted publickey for raul from 10.0.1.15 port 52144 ssh2',
    'Dec 15 08:03:40 cloudops sshd[1033]: Failed password for root from 203.0.113.45 port 40122 ssh2',
    'Dec 15 08:03:42 cloudops sshd[1033]: Failed password for root from 203.0.113.45 port 40122 ssh2',
    'Dec 15 08:03:45 cloudops sshd[1033]: Failed password for root from 203.0.113.45 port 40122 ssh2',
    'Dec 15 08:04:02 cloudops sshd[1040]: Invalid user admin from 198.51.100.7 port 51200',
    'Dec 15 08:04:03 cloudops sshd[1040]: Failed password for invalid user admin from 198.51.100.7 port 51200 ssh2',
    'Dec 15 08:10:19 cloudops sshd[1052]: Accepted publickey for ana from 10.0.1.22 port 50010 ssh2',
    'Dec 15 08:12:55 cloudops sudo:     raul : TTY=pts/0 ; PWD=/home/raul ; USER=root ; COMMAND=/usr/bin/systemctl restart nginx',
    'Dec 15 08:20:31 cloudops sshd[1077]: Failed password for root from 203.0.113.45 port 40388 ssh2',
    'Dec 15 08:20:33 cloudops sshd[1077]: Failed password for root from 203.0.113.45 port 40388 ssh2',
    'Dec 15 08:21:07 cloudops sshd[1081]: Invalid user test from 192.0.2.99 port 60001',
    'Dec 15 08:21:08 cloudops sshd[1081]: Failed password for invalid user test from 192.0.2.99 port 60001 ssh2',
    'Dec 15 08:30:44 cloudops sshd[1090]: Failed password for ben from 10.0.1.31 port 49822 ssh2',
    'Dec 15 08:30:51 cloudops sshd[1090]: Accepted password for ben from 10.0.1.31 port 49822 ssh2',
    'Dec 15 08:45:10 cloudops sshd[1102]: Failed password for root from 198.51.100.7 port 51990 ssh2',
    'Dec 15 08:45:12 cloudops sshd[1102]: Failed password for root from 198.51.100.7 port 51990 ssh2',
    'Dec 15 08:58:00 cloudops sshd[1120]: Accepted publickey for raul from 10.0.1.15 port 52300 ssh2',
  ].join('\n') + '\n';
  const access = [
    '10.0.1.15 - - [15/Dec/2026:08:00:01 +0000] "GET / HTTP/1.1" 200 5120',
    '10.0.1.22 - - [15/Dec/2026:08:00:07 +0000] "GET /api/servers HTTP/1.1" 200 1834',
    '203.0.113.45 - - [15/Dec/2026:08:01:10 +0000] "GET /wp-login.php HTTP/1.1" 404 162',
    '203.0.113.45 - - [15/Dec/2026:08:01:11 +0000] "GET /.env HTTP/1.1" 404 162',
    '10.0.1.15 - - [15/Dec/2026:08:02:30 +0000] "POST /api/deploy HTTP/1.1" 201 77',
    '198.51.100.7 - - [15/Dec/2026:08:03:02 +0000] "GET /admin HTTP/1.1" 403 199',
    '10.0.1.31 - - [15/Dec/2026:08:05:44 +0000] "GET /api/servers HTTP/1.1" 200 1834',
    '10.0.1.22 - - [15/Dec/2026:08:06:12 +0000] "GET /api/health HTTP/1.1" 500 89',
    '203.0.113.45 - - [15/Dec/2026:08:07:00 +0000] "GET /../../etc/passwd HTTP/1.1" 400 150',
    '10.0.1.15 - - [15/Dec/2026:08:09:15 +0000] "GET /api/health HTTP/1.1" 200 42',
    '10.0.1.22 - - [15/Dec/2026:08:10:00 +0000] "GET /api/servers HTTP/1.1" 200 1834',
    '198.51.100.7 - - [15/Dec/2026:08:11:30 +0000] "POST /login HTTP/1.1" 401 61',
    '198.51.100.7 - - [15/Dec/2026:08:11:31 +0000] "POST /login HTTP/1.1" 401 61',
    '10.0.1.31 - - [15/Dec/2026:08:15:22 +0000] "GET /reports/q4.pdf HTTP/1.1" 200 88412',
    '10.0.1.15 - - [15/Dec/2026:08:20:05 +0000] "GET /api/health HTTP/1.1" 503 89',
  ].join('\n') + '\n';
  const app = [
    '2026-12-15T08:00:00Z INFO  api started version=2.4.1 port=8080',
    '2026-12-15T08:02:30Z INFO  deploy requested by=raul env=staging',
    '2026-12-15T08:02:41Z WARN  slow query table=findings ms=1840',
    '2026-12-15T08:06:12Z ERROR health check failed service=db reason=timeout',
    '2026-12-15T08:06:20Z INFO  retry service=db attempt=1',
    '2026-12-15T08:06:25Z INFO  db reconnected',
    '2026-12-15T08:15:00Z WARN  disk usage high mount=/data pct=91',
    '2026-12-15T08:20:05Z ERROR health check failed service=cache reason=refused',
    '2026-12-15T08:20:40Z ERROR upstream 503 path=/api/health',
    '2026-12-15T08:30:00Z INFO  backup finished bucket=cloudops-backups-ph size_mb=512',
  ].join('\n') + '\n';
  const servers = [
    'name,env,region,ip,cpu,status',
    'web-01,prod,ap-southeast-1,10.0.1.11,72,running',
    'web-02,prod,ap-southeast-1,10.0.1.12,35,running',
    'api-01,prod,ap-southeast-1,10.0.1.21,88,running',
    'db-01,prod,ap-southeast-1,10.0.2.10,64,running',
    'web-stg,staging,ap-southeast-2,10.1.1.11,12,stopped',
    'batch-01,dev,us-east-1,10.2.1.40,95,running',
    'bastion,prod,ap-southeast-1,10.0.0.5,4,running',
  ].join('\n') + '\n';
  const instances = JSON.stringify({ Reservations: [
    { Instances: [
      { InstanceId: 'i-0a1b2c3d4e5f60001', InstanceType: 't3.micro', State: { Name: 'running' }, PrivateIpAddress: '10.0.1.11', PublicIpAddress: '54.255.10.11', Tags: [{ Key: 'Name', Value: 'web-01' }, { Key: 'Env', Value: 'prod' }] },
      { InstanceId: 'i-0a1b2c3d4e5f60002', InstanceType: 't3.micro', State: { Name: 'running' }, PrivateIpAddress: '10.0.1.12', PublicIpAddress: '54.255.10.12', Tags: [{ Key: 'Name', Value: 'web-02' }, { Key: 'Env', Value: 'prod' }] },
    ] },
    { Instances: [
      { InstanceId: 'i-0a1b2c3d4e5f60003', InstanceType: 'm5.large', State: { Name: 'running' }, PrivateIpAddress: '10.0.1.21', Tags: [{ Key: 'Name', Value: 'api-01' }, { Key: 'Env', Value: 'prod' }] },
      { InstanceId: 'i-0a1b2c3d4e5f60004', InstanceType: 't3.small', State: { Name: 'stopped' }, PrivateIpAddress: '10.1.1.11', Tags: [{ Key: 'Name', Value: 'web-stg' }, { Key: 'Env', Value: 'staging' }] },
      { InstanceId: 'i-0a1b2c3d4e5f60005', InstanceType: 'c5.xlarge', State: { Name: 'running' }, PrivateIpAddress: '10.2.1.40', Tags: [{ Key: 'Name', Value: 'batch-01' }, { Key: 'Env', Value: 'dev' }] },
    ] },
  ] }, null, 2) + '\n';
  const iam = JSON.stringify({ Users: [
    { UserName: 'raul', UserId: 'AIDA111111111RAUL01', CreateDate: '2025-03-01T08:00:00Z', PasswordLastUsed: '2026-12-15T07:58:00Z', MFA: true, Groups: ['admins'] },
    { UserName: 'ana', UserId: 'AIDA222222222ANA002', CreateDate: '2025-06-12T08:00:00Z', PasswordLastUsed: '2026-12-14T16:20:00Z', MFA: true, Groups: ['devs'] },
    { UserName: 'ben', UserId: 'AIDA333333333BEN003', CreateDate: '2025-09-30T08:00:00Z', PasswordLastUsed: '2026-12-15T08:30:51Z', MFA: false, Groups: ['devs'] },
    { UserName: 'ci-bot', UserId: 'AIDA444444444CIB004', CreateDate: '2024-01-15T08:00:00Z', MFA: false, Groups: ['automation'], AccessKeyAgeDays: 410 },
    { UserName: 'dan', UserId: 'AIDA555555555DAN005', CreateDate: '2024-11-02T08:00:00Z', PasswordLastUsed: '2026-05-01T10:00:00Z', MFA: false, Groups: ['admins'] },
  ] }, null, 2) + '\n';
  root.SEED_FS = {
    '/home/raul/': '',
    '/home/raul/.gitconfig': '[user]\n\tname = Raul\n\temail = raul@cloudops.ph\n[init]\n\tdefaultBranch = main\n[pull]\n\trebase = false\n',
    '/home/raul/notes.txt': 'Git practice: commit early, commit often\nNever commit secrets\n',
    '/home/raul/cloudops-infra/README.md': '# cloudops-infra\n\nInfrastructure and deploy scripts for the CloudOps PH API.\n',
    '/home/raul/cloudops-infra/main.tf': 'provider "aws" {\n  region = var.region\n}\n\nresource "aws_s3_bucket" "logs" {\n  bucket = "cloudops-logs-ph"\n}\n',
    '/home/raul/cloudops-infra/variables.tf': 'variable "region" {\n  default = "ap-southeast-1"\n}\n',
    '/home/raul/cloudops-infra/app/config.yaml': 'app: cloudops-api\nport: 8080\nlog_level: info\nreplicas: 2\n',
    '/home/raul/cloudops-infra/scripts/deploy.sh': { c: '#!/usr/bin/env bash\nset -euo pipefail\necho "deploying cloudops-api to ${1:-staging}"\n', mode: 0o755 },
    '/home/raul/cloudops-infra/.env': 'AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE\nAWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\nDB_PASSWORD=Sup3rS3cret!\n',
  };
  // System files exist only in the simulator (absolute paths differ on every real machine)
  root.SEED_SYS = {
    '/etc/hostname': 'cloudops\n',
    '/etc/os-release': 'PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\n',
    '/etc/passwd': 'root:x:0:0:root:/root:/bin/bash\ndaemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin\nwww-data:x:33:33:www-data:/var/www:/usr/sbin/nologin\nsshd:x:110:65534::/run/sshd:/usr/sbin/nologin\nraul:x:1000:1000:Raul:/home/raul:/bin/bash\nana:x:1001:1001:Ana:/home/ana:/bin/bash\nben:x:1002:1002:Ben:/home/ben:/bin/bash\n',
    '/etc/shells': '/bin/sh\n/bin/bash\n/usr/bin/bash\n',
    '/tmp/': '', '/var/log/': '', '/usr/bin/': '', '/bin/': '',
    '/home/ana/': '', '/home/ben/': '',
  };
  root.makeWorld = function (VFS, opts) {
    const v = new VFS(Object.assign({}, opts && opts.noSys ? {} : root.SEED_SYS, root.SEED_FS));
    // stable timestamps: everything "last modified" the morning of Dec 15, 2026
    const base = Date.UTC(2026, 11, 15, 7, 0, 0); let n = 0;
    const walk = (node) => { node.mtime = base + (n++) * 60000; if (node.t === 'd') Object.keys(node.ch).sort().forEach(k => walk(node.ch[k])); };
    walk(v.root);
    return v;
  };
  if (typeof module !== 'undefined') module.exports = { SEED_FS: root.SEED_FS, SEED_SYS: root.SEED_SYS, makeWorld: root.makeWorld };
})(typeof window !== 'undefined' ? window : globalThis);
