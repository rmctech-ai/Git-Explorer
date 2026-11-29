/* Bash Explorer — simulated cloud tools: aws (AWS CLI v2), curl (incl. the EC2 metadata service), ping.
   Safe practice: nothing leaves your browser. Account 123456789012 is AWS's documentation example account. */
(function (root) {
  'use strict';
  const S = root.BashSim || require('./bash.js');
  const CM = S.COMMANDS;
  const out = (io, s) => io.fds[1].w(s), err = (io, s) => io.fds[2].w(s);
  const ACCT = '123456789012';
  const J = v => JSON.stringify(v, null, 4) + '\n';

  function world(sh) {
    if (sh.cloud) return sh.cloud;
    const inst = JSON.parse((root.SEED_FS || {})['/home/raul/data/instances.json'] || '{"Reservations":[]}');
    sh.cloud = {
      reservations: inst.Reservations,
      buckets: {
        'cloudops-logs-ph': { created: '2025-03-02 09:14:05', objects: { 'nginx/2026-12-14.log.gz': 48211, 'nginx/2026-12-15.log.gz': 12002, 'auth/2026-12-15.log': 1834 } },
        'cloudops-backups-ph': { created: '2025-03-02 09:15:40', objects: { 'db/2026-12-14.sql.gz': 536870912, 'db/2026-12-15.sql.gz': 537919488 } },
        'cloudops-website-ph': { created: '2025-07-19 13:02:11', objects: { 'index.html': 5120, 'style.css': 2048 }, public: true },
      },
      users: [
        { UserName: 'raul', keys: [{ AccessKeyId: 'AKIAIOSFODNN7RAUL001', Status: 'Active', CreateDate: '2026-09-01T08:00:00+00:00' }], mfa: true, policies: ['AdministratorAccess'] },
        { UserName: 'ana', keys: [{ AccessKeyId: 'AKIAIOSFODNN7ANA0002', Status: 'Active', CreateDate: '2026-10-11T08:00:00+00:00' }], mfa: true, policies: ['PowerUserAccess'] },
        { UserName: 'ben', keys: [{ AccessKeyId: 'AKIAIOSFODNN7BEN0003', Status: 'Active', CreateDate: '2026-02-20T08:00:00+00:00' }], mfa: false, policies: ['ReadOnlyAccess'] },
        { UserName: 'ci-bot', keys: [{ AccessKeyId: 'AKIAIOSFODNN7CIBOT04', Status: 'Active', CreateDate: '2025-10-31T08:00:00+00:00' }, { AccessKeyId: 'AKIAIOSFODNN7CIBOT05', Status: 'Inactive', CreateDate: '2024-01-15T08:00:00+00:00' }], mfa: false, policies: ['AmazonS3FullAccess'] },
        { UserName: 'dan', keys: [], mfa: false, policies: ['AdministratorAccess'] },
      ],
      groups: [
        { GroupId: 'sg-0web000000000001', GroupName: 'web-sg', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 443, ToPort: 443, IpRanges: [{ CidrIp: '0.0.0.0/0' }] }, { IpProtocol: 'tcp', FromPort: 80, ToPort: 80, IpRanges: [{ CidrIp: '0.0.0.0/0' }] }] },
        { GroupId: 'sg-0ssh000000000002', GroupName: 'ssh-anywhere', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: '0.0.0.0/0' }] }] },
        { GroupId: 'sg-0db0000000000003', GroupName: 'db-sg', IpPermissions: [{ IpProtocol: 'tcp', FromPort: 5432, ToPort: 5432, IpRanges: [{ CidrIp: '10.0.0.0/16' }] }] },
      ],
      params: { '/cloudops/db/host': 'db-01.internal', '/cloudops/db/password': 'Sup3rS3cret!', '/cloudops/app/env': 'staging' },
      events: [
        { EventName: 'ConsoleLogin', Username: 'dan', EventTime: '2026-12-15T02:14:00+00:00', SourceIPAddress: '45.77.10.9', MFAUsed: 'No' },
        { EventName: 'ConsoleLogin', Username: 'raul', EventTime: '2026-12-15T07:58:00+00:00', SourceIPAddress: '10.0.1.15', MFAUsed: 'Yes' },
        { EventName: 'CreateAccessKey', Username: 'dan', EventTime: '2026-12-15T02:16:30+00:00', SourceIPAddress: '45.77.10.9' },
        { EventName: 'PutBucketPolicy', Username: 'dan', EventTime: '2026-12-15T02:18:02+00:00', SourceIPAddress: '45.77.10.9' },
        { EventName: 'StopInstances', Username: 'ana', EventTime: '2026-12-14T18:00:00+00:00', SourceIPAddress: '10.0.1.22' },
      ],
    };
    return sh.cloud;
  }

  /* ----- a small JMESPath subset for --query ----- */
  function jmes(expr, data) {
    let i = 0; const s = expr;
    const ws = () => { while (s[i] === ' ') i++; };
    function parseExpr() { let v = parsePipeTerm(); ws(); while (s[i] === '|') { i++; ws(); const rest = s.slice(i); i = s.length; v = jmes(rest, v); } return v; }
    function parsePipeTerm() { return chain(null, true); }
    function ident() { ws(); if (s[i] === '"') { const j = s.indexOf('"', i + 1); const n = s.slice(i + 1, j); i = j + 1; return n; } const m = s.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/); if (!m) return null; i += m[0].length; return m[0]; }
    function literal() { ws(); if (s[i] === "'") { const j = s.indexOf("'", i + 1); const v = s.slice(i + 1, j); i = j + 1; return v; } if (s[i] === '`') { const j = s.indexOf('`', i + 1); const v = JSON.parse(s.slice(i + 1, j)); i = j + 1; return v; } return undefined; }
    // apply a chain of field / index / projection operations to cur
    function chain(cur, top) {
      let val = top ? data : cur; let projected = false;
      const apply = (fn) => { if (projected) { val = (val || []).map(fn).filter(x => x !== null && x !== undefined); } else val = fn(val); };
      for (;;) {
        ws();
        if (i >= s.length || s[i] === '|' || s[i] === ',' || s[i] === ']' || s[i] === '}' || s[i] === ')') break;
        if (s[i] === '.') { i++; ws(); if (s[i] === '[' || s[i] === '{') continue; const name = ident(); apply(v => v == null ? null : v[name] === undefined ? null : v[name]); continue; }
        if (s[i] === '[') {
          i++; ws();
          if (s[i] === ']') { i++; const flat = []; const src = projected ? val : [val]; for (const v of src) if (Array.isArray(v)) for (const x of v) { if (projected && Array.isArray(x)) flat.push(...x); else flat.push(x); } val = projected ? flat : (Array.isArray(val) ? val.flat(0) : null); if (!projected && Array.isArray(data) && false) {} projected = true; if (!Array.isArray(val)) val = []; continue; }
          if (s[i] === '*') { i += 2; if (!projected && !Array.isArray(val)) val = []; projected = true; continue; }
          if (s[i] === '?') { i++; const cond = parseCond(); ws(); i++; const src = projected ? val : val; val = (src || []).filter(cond); projected = true; continue; }
          if (/[-0-9]/.test(s[i])) { const m = s.slice(i).match(/^-?\d+/); i += m[0].length; ws(); i++; const n = +m[0]; apply(v => Array.isArray(v) ? (v[n < 0 ? v.length + n : n] ?? null) : null); continue; }
          // multiselect list
          const exprs = []; for (;;) { ws(); const st = i; let depth = 0; while (i < s.length && !(depth === 0 && (s[i] === ',' || s[i] === ']'))) { if (s[i] === '[' || s[i] === '{') depth++; if (s[i] === ']' || s[i] === '}') depth--; i++; } exprs.push(s.slice(st, i).trim()); if (s[i] === ',') { i++; continue; } i++; break; }
          apply(v => v == null ? null : exprs.map(e => jmes(e, v)));
          continue;
        }
        if (s[i] === '{') {
          i++; const pairs = [];
          for (;;) { ws(); const k = ident(); ws(); i++; ws(); const st = i; let depth = 0; while (i < s.length && !(depth === 0 && (s[i] === ',' || s[i] === '}'))) { if (s[i] === '[' || s[i] === '{') depth++; if (s[i] === ']' || s[i] === '}') depth--; i++; } pairs.push([k, s.slice(st, i).trim()]); if (s[i] === ',') { i++; continue; } i++; break; }
          apply(v => { if (v == null) return null; const o = {}; for (const [k, e] of pairs) o[k] = jmes(e, v); return o; });
          continue;
        }
        const name = ident(); if (name == null) throw new Error('Bad value for --query ' + expr);
        if (name === 'length' && s[i] === '(') { const j = s.indexOf(')', i); const inner = s.slice(i + 1, j); i = j + 1; const v = jmes(inner === '@' ? '@' : inner, val); val = Array.isArray(v) || typeof v === 'string' ? v.length : v && typeof v === 'object' ? Object.keys(v).length : null; continue; }
        apply(v => v == null ? null : v[name] === undefined ? null : v[name]);
      }
      return val;
    }
    function parseCond() {
      ws(); const st = i; while (i < s.length && !/[=!<>]/.test(s[i]) && s[i] !== ']') i++;
      const left = s.slice(st, i).trim(); if (s[i] === ']') return v => !!jmes(left, v);
      const op = s.slice(i).match(/^(==|!=|<=|>=|<|>)/)[0]; i += op.length;
      const lit = literal();
      return v => { const x = jmes(left, v); switch (op) { case '==': return JSON.stringify(x) === JSON.stringify(lit); case '!=': return JSON.stringify(x) !== JSON.stringify(lit); case '<': return x < lit; case '>': return x > lit; case '<=': return x <= lit; case '>=': return x >= lit; } };
    }
    if (expr.trim() === '@') return data;
    return parseExpr();
  }
  function toText(v) {
    // AWS CLI text output: scalars tab-separated per row
    if (v === null || v === undefined) return 'None\n';
    if (typeof v !== 'object') return String(v) + '\n';
    if (Array.isArray(v)) {
      if (v.every(x => x === null || typeof x !== 'object')) return v.map(x => x == null ? 'None' : String(x)).join('\t') + '\n';
      return v.map(x => toText(x)).join('');
    }
    const scal = Object.keys(v).filter(k => v[k] === null || typeof v[k] !== 'object');
    let o = scal.length ? scal.map(k => v[k] == null ? 'None' : String(v[k])).join('\t') + '\n' : '';
    for (const k of Object.keys(v)) if (v[k] && typeof v[k] === 'object') o += toText(v[k]);
    return o;
  }
  function toTable(v, title) {
    const rows = Array.isArray(v) ? v : [v];
    const cells = rows.map(r => Array.isArray(r) ? r.map(x => String(x ?? 'None')) : r && typeof r === 'object' ? Object.values(r).map(x => typeof x === 'object' ? JSON.stringify(x) : String(x ?? 'None')) : [String(r)]);
    const n = Math.max(1, ...cells.map(r => r.length)); const w = []; cells.forEach(r => r.forEach((c, i) => { w[i] = Math.max(w[i] || 0, c.length); }));
    const total = w.reduce((a, b) => a + b + 3, 1) - 2;
    let o = '-'.repeat(total + 2) + '\n|' + (title || '').padStart(Math.floor((total + (title || '').length) / 2)).padEnd(total) + '|\n' + '+' + w.map(x => '-'.repeat(x + 2)).join('+') + '+\n';
    for (const r of cells) o += '|' + w.map((x, i) => ' ' + (r[i] || '').padEnd(x) + ' ').join('|') + '|\n';
    return o + '+' + w.map(x => '-'.repeat(x + 2)).join('+') + '+\n';
  }
  function emit(sh, io, data, opts2, title) {
    let v = data;
    if (opts2.query) { try { v = jmes(opts2.query, data); } catch (e) { err(io, '\nBad value for --query ' + opts2.query + ': ' + e.message + '\n\n'); return 255; } }
    const fmt = opts2.output || 'json';
    if (fmt === 'text') out(io, toText(v));
    else if (fmt === 'table') out(io, toTable(v, title));
    else if (fmt === 'yaml') out(io, JSON.stringify(v, null, 2).replace(/[{}\[\],]/g, '').replace(/"/g, '').replace(/^\s*\n/gm, '') + '\n');
    else out(io, J(v));
    return 0;
  }
  const humanSize = n => { const u = ['Bytes', 'KiB', 'MiB', 'GiB', 'TiB']; let i = 0; let v = n; while (v >= 1024 && i < 4) { v /= 1024; i++; } return (i ? v.toFixed(1) : String(v)) + ' ' + u[i]; };

  CM.aws = (sh, args, io) => {
    const W = world(sh);
    const o = { output: null, query: null, region: null, profile: null }; const pos = []; const kv = {};
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--output') { o.output = args[++i]; continue; } if (a === '--query') { o.query = args[++i]; continue; }
      if (a === '--region') { o.region = args[++i]; continue; } if (a === '--profile') { o.profile = args[++i]; continue; }
      if (a === '--no-cli-pager' || a === '--no-paginate' || a === '--dryrun' || a === '--recursive' || a === '--with-decryption' || a === '--human-readable' || a === '--summarize') { kv[a.slice(2)] = true; continue; }
      if (a === '--version') { out(io, 'aws-cli/2.17.0 Python/3.11.9 Linux/6.8.0-1018-aws exe/x86_64.ubuntu.24\n'); return 0; }
      if (a.startsWith('--')) { const [k, v] = a.slice(2).split(/=(.*)/s); kv[k] = v != null ? v : args[++i]; continue; }
      pos.push(a);
    }
    if (!o.output) o.output = sh.getVar('AWS_DEFAULT_OUTPUT') || 'json';
    const region = o.region || sh.getVar('AWS_REGION') || sh.getVar('AWS_DEFAULT_REGION') || 'ap-southeast-1';
    const [svc, op, ...rest] = pos;
    const bad = () => { err(io, '\nusage: aws [options] <command> <subcommand> [<subcommand> ...] [parameters]\nTo see help text, you can run:\n\n  aws help\n  aws <command> help\n  aws <command> <subcommand> help\n\naws: error: argument operation: Invalid choice, valid choices are:\n\n'); return 252; };
    if (!svc) return bad();
    const allInst = () => W.reservations.flatMap(r => r.Instances);
    switch (svc) {
      case 'sts':
        if (op === 'get-caller-identity') return emit(sh, io, { UserId: 'AIDA111111111RAUL01', Account: ACCT, Arn: 'arn:aws:iam::' + ACCT + ':user/raul' }, o);
        return bad();
      case 'configure':
        if (op === 'list') { out(io, '      Name                    Value             Type    Location\n      ----                    -----             ----    --------\n   profile                <not set>             None    None\n access_key     ****************L001 shared-credentials-file    \n secret_key     ****************xKEY shared-credentials-file    \n    region           ' + region.padEnd(15) + '      config-file    ~/.aws/config\n'); return 0; }
        if (op === 'get') { const k = rest[0]; out(io, (k === 'region' ? region : k === 'output' ? 'json' : '') + '\n'); return 0; }
        err(io, 'aws configure: (simulator) interactive setup is disabled. Never paste real keys into a website.\n'); return 1;
      case 's3': {
        if (op === 'ls') {
          const target = rest[0];
          if (!target) { out(io, Object.entries(W.buckets).map(([n, b]) => b.created + ' ' + n + '\n').join('')); return 0; }
          const m = target.match(/^s3:\/\/([^/]+)\/?(.*)$/); if (!m) { err(io, '\nUnknown options: ' + target + '\n'); return 252; }
          const b = W.buckets[m[1]]; if (!b) { err(io, '\nAn error occurred (NoSuchBucket) when calling the ListObjectsV2 operation: The specified bucket does not exist\n'); return 254; }
          const prefix = m[2];
          const keys = Object.keys(b.objects).filter(k => k.startsWith(prefix)).sort();
          let s = ''; const dirs = new Set(); let total = 0;
          for (const k of keys) {
            const restK = k.slice(prefix.length);
            if (!kv.recursive && restK.includes('/')) { dirs.add(restK.split('/')[0]); continue; }
            total += b.objects[k];
            s += '2026-12-15 08:30:00 ' + (kv['human-readable'] ? humanSize(b.objects[k]).padStart(10) : String(b.objects[k]).padStart(10)) + ' ' + (kv.recursive ? k : restK) + '\n';
          }
          let pre = [...dirs].sort().map(d => '                           PRE ' + d + '/\n').join('');
          out(io, pre + s);
          if (kv.summarize) out(io, '\nTotal Objects: ' + keys.length + '\n   Total Size: ' + (kv['human-readable'] ? humanSize(total) : total) + '\n');
          return 0;
        }
        if (op === 'mb') { const m = (rest[0] || '').match(/^s3:\/\/([a-z0-9.-]{3,63})$/); if (!m) { err(io, 'make_bucket failed: ' + rest[0] + ' Parameter validation failed: Invalid bucket name\n'); return 1; } if (W.buckets[m[1]]) { err(io, 'make_bucket failed: ' + rest[0] + ' An error occurred (BucketAlreadyOwnedByYou) when calling the CreateBucket operation: Your previous request to create the named bucket succeeded and you already own it.\n'); return 1; } W.buckets[m[1]] = { created: '2026-12-15 09:00:00', objects: {} }; out(io, 'make_bucket: ' + m[1] + '\n'); return 0; }
        if (op === 'cp' || op === 'mv') {
          const [src, dst] = rest; const sm = (src || '').match(/^s3:\/\/([^/]+)\/(.*)$/), dm = (dst || '').match(/^s3:\/\/([^/]+)\/?(.*)$/);
          if (!sm && dm) { // upload
            const n = sh.vfs.get(sh.vfs.norm(src, sh.cwd)); if (!n || n.t !== 'f') { err(io, 'The user-provided path ' + src + ' does not exist.\n'); return 255; }
            const b = W.buckets[dm[1]]; if (!b) { err(io, 'upload failed: ' + src + ' to ' + dst + ' An error occurred (NoSuchBucket) when calling the PutObject operation: The specified bucket does not exist\n'); return 1; }
            const key = !dm[2] || dm[2].endsWith('/') ? dm[2] + src.split('/').pop() : dm[2];
            b.objects[key] = new TextEncoder().encode(n.c).length; (b.data = b.data || {})[key] = n.c;
            out(io, (kv.dryrun ? '(dryrun) ' : '') + (op === 'mv' ? 'move: ' : 'upload: ') + src + ' to s3://' + dm[1] + '/' + key + '\n');
            if (op === 'mv' && !kv.dryrun) { const abs = sh.vfs.norm(src, sh.cwd); const [p, nm] = sh.vfs.parent(abs); delete p.ch[nm]; }
            return 0;
          }
          if (sm && !dm) { // download
            const b = W.buckets[sm[1]]; if (!b || !(sm[2] in b.objects)) { err(io, 'fatal error: An error occurred (404) when calling the HeadObject operation: Key "' + sm[2] + '" does not exist\n'); return 1; }
            let target = dst === '.' || dst.endsWith('/') ? (dst === '.' ? '' : dst) + sm[2].split('/').pop() : dst;
            sh.vfs.write(sh.vfs.norm(target, sh.cwd), (b.data && b.data[sm[2]]) || '(simulated object: ' + b.objects[sm[2]] + ' bytes)\n');
            out(io, 'download: s3://' + sm[1] + '/' + sm[2] + ' to ' + (target.includes('/') ? target : './' + target) + '\n'); return 0;
          }
          err(io, 'usage: aws s3 cp <LocalPath> <S3Uri> or <S3Uri> <LocalPath>\n'); return 252;
        }
        if (op === 'rm') { const m = (rest[0] || '').match(/^s3:\/\/([^/]+)\/(.*)$/); const b = m && W.buckets[m[1]]; if (!b) { err(io, 'fatal error: NoSuchBucket\n'); return 1; } const ks = Object.keys(b.objects).filter(k => kv.recursive ? k.startsWith(m[2]) : k === m[2]); ks.forEach(k => { delete b.objects[k]; out(io, (kv.dryrun ? '(dryrun) ' : '') + 'delete: s3://' + m[1] + '/' + k + '\n'); }); return 0; }
        if (op === 'sync') { const src = rest[0], dst = rest[1]; const n = sh.vfs.get(sh.vfs.norm(src, sh.cwd)); const dm = (dst || '').match(/^s3:\/\/([^/]+)\/?(.*)$/); if (!n || !dm || !W.buckets[dm[1]]) { err(io, 'fatal error: sync source or destination not found\n'); return 1; } const walk = (nd, p) => { if (nd.t === 'd') Object.keys(nd.ch).sort().forEach(k => walk(nd.ch[k], p ? p + '/' + k : k)); else { const key = (dm[2] ? dm[2].replace(/\/$/, '') + '/' : '') + p; W.buckets[dm[1]].objects[key] = nd.c.length; out(io, (kv.dryrun ? '(dryrun) ' : '') + 'upload: ' + src.replace(/\/$/, '') + '/' + p + ' to s3://' + dm[1] + '/' + key + '\n'); } }; walk(n, ''); return 0; }
        return bad();
      }
      case 's3api':
        if (op === 'get-public-access-block') { const b = kv.bucket; if (!W.buckets[b]) { err(io, '\nAn error occurred (NoSuchBucket) when calling the GetPublicAccessBlock operation: The specified bucket does not exist\n'); return 254; } if (W.buckets[b].public) { err(io, '\nAn error occurred (NoSuchPublicAccessBlockConfiguration) when calling the GetPublicAccessBlock operation: The public access block configuration was not found\n'); return 254; } return emit(sh, io, { PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true, BlockPublicPolicy: true, RestrictPublicBuckets: true } }, o); }
        if (op === 'list-buckets') return emit(sh, io, { Buckets: Object.entries(W.buckets).map(([n, b]) => ({ Name: n, CreationDate: b.created.replace(' ', 'T') + '+00:00' })), Owner: { ID: 'a1b2c3d4e5f6' } }, o);
        if (op === 'get-bucket-encryption') { if (!W.buckets[kv.bucket]) { err(io, '\nAn error occurred (NoSuchBucket) when calling the GetBucketEncryption operation: The specified bucket does not exist\n'); return 254; } return emit(sh, io, { ServerSideEncryptionConfiguration: { Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' }, BucketKeyEnabled: false }] } }, o); }
        return bad();
      case 'ec2': {
        if (op === 'describe-instances') {
          let res = W.reservations.map(r => ({ Instances: r.Instances.slice() }));
          const filt = kv.filters || null; const ids = kv['instance-ids'] ? kv['instance-ids'].split(/[ ,]+/) : null;
          // also collect space separated instance ids after --instance-ids
          if (filt) { const m = filt.match(/Name=([^,]+),Values=(.+)/); if (m) { const vals = m[2].split(','); res = res.map(r => ({ Instances: r.Instances.filter(x => m[1] === 'instance-state-name' ? vals.includes(x.State.Name) : m[1].startsWith('tag:') ? (x.Tags || []).some(t => t.Key === m[1].slice(4) && vals.includes(t.Value)) : m[1] === 'instance-type' ? vals.includes(x.InstanceType) : true) })).filter(r => r.Instances.length); } }
          if (ids) res = res.map(r => ({ Instances: r.Instances.filter(x => ids.includes(x.InstanceId)) })).filter(r => r.Instances.length);
          if (ids && !res.length) { err(io, '\nAn error occurred (InvalidInstanceID.NotFound) when calling the DescribeInstances operation: The instance ID \'' + ids[0] + '\' does not exist\n'); return 254; }
          return emit(sh, io, { Reservations: res }, o, 'DescribeInstances');
        }
        if (op === 'stop-instances' || op === 'start-instances' || op === 'terminate-instances') {
          const ids = (kv['instance-ids'] || '').split(/[ ,]+/).filter(Boolean); const list = [];
          for (const id of ids) { const x = allInst().find(y => y.InstanceId === id); if (!x) { err(io, '\nAn error occurred (InvalidInstanceID.NotFound) when calling the ' + op.replace(/(^|-)(\w)/g, (m, a, b) => b.toUpperCase()) + ' operation: The instance ID \'' + id + '\' does not exist\n'); return 254; } const prev = x.State.Name; if (kv.dryrun) { err(io, '\nAn error occurred (DryRunOperation) when calling the StopInstances operation: Request would have succeeded, but DryRun flag is set.\n'); return 254; } x.State = { Name: op === 'stop-instances' ? 'stopping' : op === 'start-instances' ? 'pending' : 'shutting-down' }; list.push({ InstanceId: id, CurrentState: x.State, PreviousState: { Name: prev } }); }
          const key = op === 'stop-instances' ? 'StoppingInstances' : op === 'start-instances' ? 'StartingInstances' : 'TerminatingInstances';
          return emit(sh, io, { [key]: list }, o);
        }
        if (op === 'describe-security-groups') return emit(sh, io, { SecurityGroups: W.groups }, o, 'DescribeSecurityGroups');
        if (op === 'describe-regions') return emit(sh, io, { Regions: ['ap-southeast-1', 'ap-southeast-2', 'us-east-1', 'eu-west-1'].map(r => ({ RegionName: r, Endpoint: 'ec2.' + r + '.amazonaws.com', OptInStatus: 'opt-in-not-required' })) }, o, 'DescribeRegions');
        if (op === 'create-tags') return 0;
        return bad();
      }
      case 'iam': {
        if (op === 'list-users') return emit(sh, io, { Users: W.users.map(u => ({ Path: '/', UserName: u.UserName, UserId: 'AIDA' + u.UserName.toUpperCase().padEnd(17, '0').slice(0, 17), Arn: 'arn:aws:iam::' + ACCT + ':user/' + u.UserName, CreateDate: '2025-03-01T08:00:00+00:00' })) }, o, 'ListUsers');
        if (op === 'list-access-keys') { const u = W.users.find(x => x.UserName === kv['user-name']); if (!u) { err(io, '\nAn error occurred (NoSuchEntity) when calling the ListAccessKeys operation: The user with name ' + kv['user-name'] + ' cannot be found.\n'); return 254; } return emit(sh, io, { AccessKeyMetadata: u.keys.map(k => Object.assign({ UserName: u.UserName }, k)) }, o, 'ListAccessKeys'); }
        if (op === 'list-mfa-devices') { const u = W.users.find(x => x.UserName === kv['user-name']); if (!u) { err(io, '\nAn error occurred (NoSuchEntity) when calling the ListMFADevices operation: The user with name ' + kv['user-name'] + ' cannot be found.\n'); return 254; } return emit(sh, io, { MFADevices: u.mfa ? [{ UserName: u.UserName, SerialNumber: 'arn:aws:iam::' + ACCT + ':mfa/' + u.UserName, EnableDate: '2025-03-01T08:00:00+00:00' }] : [] }, o); }
        if (op === 'list-attached-user-policies') { const u = W.users.find(x => x.UserName === kv['user-name']); if (!u) { err(io, '\nAn error occurred (NoSuchEntity) when calling the ListAttachedUserPolicies operation: The user with name ' + kv['user-name'] + ' cannot be found.\n'); return 254; } return emit(sh, io, { AttachedPolicies: u.policies.map(p => ({ PolicyName: p, PolicyArn: 'arn:aws:iam::aws:policy/' + p })) }, o); }
        if (op === 'update-access-key') { const u = W.users.find(x => x.UserName === kv['user-name']); const k = u && u.keys.find(x => x.AccessKeyId === kv['access-key-id']); if (!k) { err(io, '\nAn error occurred (NoSuchEntity) when calling the UpdateAccessKey operation: The Access Key with id ' + kv['access-key-id'] + ' cannot be found.\n'); return 254; } k.Status = kv.status; return 0; }
        return bad();
      }
      case 'ssm':
        if (op === 'get-parameter') { const n = kv.name; if (!(n in W.params)) { err(io, '\nAn error occurred (ParameterNotFound) when calling the GetParameter operation: \n'); return 254; } const secret = /password|secret/.test(n); return emit(sh, io, { Parameter: { Name: n, Type: secret ? 'SecureString' : 'String', Value: secret && !kv['with-decryption'] ? 'AQICAHh...encrypted...==' : W.params[n], Version: 3, ARN: 'arn:aws:ssm:' + region + ':' + ACCT + ':parameter' + n } }, o); }
        if (op === 'get-parameters-by-path') return emit(sh, io, { Parameters: Object.keys(W.params).filter(k => k.startsWith(kv.path || '/')).map(k => ({ Name: k, Type: /password/.test(k) ? 'SecureString' : 'String', Value: /password/.test(k) && !kv['with-decryption'] ? 'AQICAHh...encrypted...==' : W.params[k] })) }, o);
        return bad();
      case 'cloudtrail':
        if (op === 'lookup-events') {
          let ev = W.events.slice(); const la = kv['lookup-attributes'];
          if (la) { const m = la.match(/AttributeKey=(\w+),AttributeValue=(.+)/); if (m) ev = ev.filter(e => (m[1] === 'EventName' ? e.EventName : m[1] === 'Username' ? e.Username : '') === m[2]); }
          if (kv['max-results']) ev = ev.slice(0, +kv['max-results']);
          return emit(sh, io, { Events: ev.map((e, i) => ({ EventId: 'evt-000' + (i + 1), EventName: e.EventName, EventTime: e.EventTime, Username: e.Username, CloudTrailEvent: JSON.stringify({ sourceIPAddress: e.SourceIPAddress, additionalEventData: e.MFAUsed ? { MFAUsed: e.MFAUsed } : {} }) })) }, o);
        }
        return bad();
      case 'help': out(io, 'aws help — (simulator) supports: sts, s3, s3api, ec2, iam, ssm, cloudtrail, configure\n'); return 0;
    }
    err(io, '\nusage: aws [options] <command> <subcommand> [<subcommand> ...] [parameters]\naws: error: argument command: Invalid choice: \'' + svc + '\'\n'); return 252;
  };

  /* ----- curl ----- */
  const IMDS_TOKEN = 'AQAEAFakeTokenForPractice_RotatesEvery6h==';
  function route(sh, method, url, headers, data) {
    const W = world(sh);
    const m = url.match(/^(https?):\/\/([^/:]+)(?::(\d+))?(\/[^?#]*)?(\?[^#]*)?/);
    if (!m) return { code: 3, err: 'curl: (3) URL rejected: Malformed input to a URL function' };
    const host = m[2], path = m[4] || '/';
    const json = (status, obj, extra) => ({ status, body: JSON.stringify(obj) + '\n', type: 'application/json', extra });
    if (host === '169.254.169.254') {
      if (method === 'PUT' && path === '/latest/api/token') { if (!headers['x-aws-ec2-metadata-token-ttl-seconds']) return { status: 400, body: '', type: 'text/plain' }; return { status: 200, body: IMDS_TOKEN, type: 'text/plain' }; }
      if (sh.imdsV2Only !== false && headers['x-aws-ec2-metadata-token'] !== IMDS_TOKEN) return { status: 401, body: '', type: 'text/plain' };
      const md = { '/latest/meta-data/': 'ami-id\nhostname\niam/\ninstance-id\ninstance-type\nlocal-ipv4\nplacement/\npublic-ipv4\nsecurity-groups', '/latest/meta-data/instance-id': 'i-0a1b2c3d4e5f60001', '/latest/meta-data/instance-type': 't3.micro', '/latest/meta-data/ami-id': 'ami-0abcdef1234567890', '/latest/meta-data/hostname': 'ip-10-0-1-11.ap-southeast-1.compute.internal', '/latest/meta-data/local-ipv4': '10.0.1.11', '/latest/meta-data/public-ipv4': '54.255.10.11', '/latest/meta-data/placement/region': 'ap-southeast-1', '/latest/meta-data/placement/availability-zone': 'ap-southeast-1a', '/latest/meta-data/placement/': 'availability-zone\nregion', '/latest/meta-data/security-groups': 'web-sg', '/latest/meta-data/iam/': 'info\nsecurity-credentials/', '/latest/meta-data/iam/security-credentials/': 'cloudops-ec2-role', '/latest/meta-data/iam/security-credentials/cloudops-ec2-role': JSON.stringify({ Code: 'Success', Type: 'AWS-HMAC', AccessKeyId: 'ASIAIOSFODNN7EXAMPLE', SecretAccessKey: '(hidden in the simulator)', Token: '(temporary session token)', Expiration: '2026-12-15T15:00:00Z' }, null, 2), '/latest/dynamic/instance-identity/document': JSON.stringify({ accountId: ACCT, region: 'ap-southeast-1', instanceId: 'i-0a1b2c3d4e5f60001', instanceType: 't3.micro', privateIp: '10.0.1.11' }, null, 2) };
      const key = path; if (key in md) return { status: 200, body: md[key], type: 'text/plain' };
      return { status: 404, body: '<?xml version="1.0" encoding="iso-8859-1"?>\n<title>404 - Not Found</title>\n', type: 'text/html' };
    }
    if (host === 'api.cloudops.ph') {
      if (path === '/health') return json(200, { status: 'ok', version: '2.4.1', uptime_s: 3600 });
      if (path === '/v1/servers') { if (!headers.authorization) return json(401, { error: 'missing token' }); return json(200, allServers()); }
      if (path === '/v1/deploy' && method === 'POST') { if (!headers.authorization) return json(401, { error: 'missing token' }); let body = {}; try { body = JSON.parse(data || '{}'); } catch (e) { return json(400, { error: 'invalid JSON' }); } return json(201, { deployed: body.service || 'api', env: body.env || 'staging', id: 'dep-7731' }); }
      if (path === '/v1/whoami') return json(headers.authorization ? 200 : 401, headers.authorization ? { user: 'raul', role: 'admin' } : { error: 'missing token' });
      return json(404, { error: 'not found', path });
    }
    if (host === 'status.cloudops.ph') { if (path === '/' || path === '/index.html') return { status: 200, body: '<h1>All systems operational</h1>\n', type: 'text/html' }; if (path === '/degraded') return { status: 503, body: 'Service Unavailable\n', type: 'text/plain' }; return { status: 404, body: 'Not Found\n', type: 'text/plain' }; }
    if (host === 'checkip.amazonaws.com') return { status: 200, body: '203.0.113.200\n', type: 'text/plain' };
    if (host === 'example.com' || host === 'www.example.com') return { status: 200, body: '<!doctype html>\n<html>\n<head><title>Example Domain</title></head>\n<body><h1>Example Domain</h1></body>\n</html>\n', type: 'text/html' };
    if (host === 'httpbin.org' || host === 'localhost') { if (path.startsWith('/status/')) { const c = +path.split('/')[2] || 200; return { status: c, body: '', type: 'text/plain' }; } if (path === '/get' || path === '/headers') return json(200, { headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.replace(/(^|-)\w/g, x => x.toUpperCase()), v])), url }); if (path === '/post') return json(200, { data: data || '', json: (() => { try { return JSON.parse(data); } catch (e) { return null; } })() }); if (path === '/ip') return json(200, { origin: '203.0.113.200' }); return json(404, {}); }
    return { code: 6, err: 'curl: (6) Could not resolve host: ' + host };
    function allServers() { return W.reservations.flatMap(r => r.Instances).map(x => ({ id: x.InstanceId, name: (x.Tags.find(t => t.Key === 'Name') || {}).Value, state: x.State.Name, ip: x.PrivateIpAddress })); }
  }
  const REASON = { 200: 'OK', 201: 'Created', 204: 'No Content', 301: 'Moved Permanently', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 500: 'Internal Server Error', 503: 'Service Unavailable' };
  CM.curl = (sh, args, io) => {
    let method = null, url = null, outFile = null, write = null, silent = false, showErr = false, head = false, include = false, fail = false, data = null, verbose = false;
    const headers = {};
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-X' || a === '--request') { method = args[++i]; continue; }
      if (a === '-H' || a === '--header') { const h = args[++i]; const k = h.indexOf(':'); headers[h.slice(0, k).trim().toLowerCase()] = h.slice(k + 1).trim(); continue; }
      if (a === '-o' || a === '--output') { outFile = args[++i]; continue; }
      if (a === '-w' || a === '--write-out') { write = args[++i]; continue; }
      if (a === '-d' || a === '--data' || a === '--data-raw' || a === '--json') { data = args[++i]; if (a === '--json') { headers['content-type'] = 'application/json'; } continue; }
      if (a === '-m' || a === '--max-time' || a === '--connect-timeout' || a === '--retry' || a === '-u' || a === '-A') { i++; continue; }
      if (a === '-I' || a === '--head') { head = true; continue; }
      if (a === '-O') { continue; }
      if (/^-[sSfLiIvkO]+$/.test(a)) { if (a.includes('s')) silent = true; if (a.includes('S')) showErr = true; if (a.includes('f')) fail = true; if (a.includes('i')) include = true; if (a.includes('I')) head = true; if (a.includes('v')) verbose = true; continue; }
      if (a === '--silent') { silent = true; continue; } if (a === '--fail') { fail = true; continue; } if (a === '--show-error') { showErr = true; continue; } if (a === '--location' || a === '--insecure') continue;
      url = a;
    }
    if (!url) { err(io, "curl: try 'curl --help' or 'curl --manual' for more information\n"); return 2; }
    if (!/^https?:\/\//.test(url)) url = 'http://' + url;
    if (!method) method = head ? 'HEAD' : data != null ? 'POST' : 'GET';
    const r = route(sh, method, url, headers, data);
    if (r.code) { if (!silent || showErr) err(io, r.err + '\n'); if (write) out(io, write.replace(/%\{http_code\}/g, '000').replace(/\\n/g, '\n')); return r.code; }
    const hdr = 'HTTP/1.1 ' + r.status + ' ' + (REASON[r.status] || '') + '\r\nContent-Type: ' + r.type + '\r\nContent-Length: ' + r.body.length + '\r\nServer: cloudops-edge\r\n\r\n';
    if (fail && r.status >= 400) { if (!silent || showErr) err(io, 'curl: (22) The requested URL returned error: ' + r.status + '\n'); if (write) out(io, write.replace(/%\{http_code\}/g, String(r.status)).replace(/\\n/g, '\n')); return 22; }
    let body = head ? hdr : (include ? hdr : '') + r.body;
    if (outFile) { if (outFile !== '/dev/null') sh.vfs.write(sh.vfs.norm(outFile, sh.cwd), body); }
    else out(io, body);
    if (write) out(io, write.replace(/%\{http_code\}/g, String(r.status)).replace(/%\{content_type\}/g, r.type).replace(/%\{size_download\}/g, String(r.body.length)).replace(/%\{time_total\}/g, '0.042').replace(/\\n/g, '\n'));
    return 0;
  };
  CM.wget = (sh, args, io) => { const url = args.filter(a => !a.startsWith('-')).pop(); const q = args.includes('-q'); const r = route(sh, 'GET', /^https?:/.test(url) ? url : 'http://' + url, {}, null); if (r.code) { err(io, 'wget: unable to resolve host address\n'); return 4; } if (args.includes('-O')) { const t = args[args.indexOf('-O') + 1]; if (t === '-') { out(io, r.body); return 0; } sh.vfs.write(sh.vfs.norm(t, sh.cwd), r.body); } else sh.vfs.write(sh.vfs.norm(url.split('/').pop() || 'index.html', sh.cwd), r.body); if (!q) err(io, 'HTTP request sent, awaiting response... ' + r.status + ' ' + (REASON[r.status] || '') + '\n'); return r.status >= 400 ? 8 : 0; };
  CM.ping = (sh, args, io) => {
    const host = args.filter(a => !a.startsWith('-') && !/^\d+$/.test(a)).pop(); const ci = args.indexOf('-c'); const n = ci >= 0 ? +args[ci + 1] : 4;
    const known = { 'localhost': '127.0.0.1', '10.0.1.11': '10.0.1.11', 'web-01': '10.0.1.11', 'db-01.internal': '10.0.2.10', 'example.com': '93.184.215.14', '8.8.8.8': '8.8.8.8', '1.1.1.1': '1.1.1.1', 'api.cloudops.ph': '54.255.10.20' };
    if (!host) { err(io, 'ping: usage error: Destination address required\n'); return 1; }
    if (!(host in known)) { err(io, 'ping: ' + host + ': Name or service not known\n'); return 2; }
    const ip = known[host]; let s = 'PING ' + host + ' (' + ip + ') 56(84) bytes of data.\n';
    for (let i = 1; i <= n; i++) s += '64 bytes from ' + ip + ': icmp_seq=' + i + ' ttl=64 time=' + (0.4 + i / 10).toFixed(2) + ' ms\n';
    s += '\n--- ' + host + ' ping statistics ---\n' + n + ' packets transmitted, ' + n + ' received, 0% packet loss, time ' + (n - 1) * 1001 + 'ms\n';
    out(io, s); return 0;
  };
  CM.systemctl = (sh, args, io) => { const unit = args[args.length - 1]; const act = args[0]; if (act === 'is-active') { const ok = ['nginx', 'sshd', 'ssh', 'cron'].includes(unit); out(io, (ok ? 'active' : 'inactive') + '\n'); return ok ? 0 : 3; } if (act === 'status') { out(io, '● ' + unit + '.service\n     Active: active (running) since Mon 2026-12-15 07:00:00 UTC; 2h ago\n'); return 0; } if (['start', 'stop', 'restart', 'reload', 'enable'].includes(act)) { if (sh.user !== 'root') { err(io, 'Failed to ' + act + ' ' + unit + '.service: Interactive authentication required.\n'); return 1; } return 0; } return 0; };
  CM.sudo = (sh, args, io) => { if (!args.length) { err(io, 'usage: sudo command\n'); return 1; } const saved = sh.user; sh.user = 'root'; try { return sh.invoke(args[0], args.slice(1), io); } finally { sh.user = saved; } };
  S.cloudWorld = world; S.jmes = jmes;
})(typeof window !== 'undefined' ? window : globalThis);
