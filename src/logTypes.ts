// Recognises the common kinds of log from their first lines.

export const LOG_TYPES = {
  json: 'JSON lines',
  access: 'Web server access',
  klog: 'Kubernetes (klog)',
  syslog: 'Syslog',
  windows: 'Windows / W3C',
  python: 'Python logging',
  log4j: 'Log4j / Logback',
  apache: 'Apache error',
  apt: 'APT history',
  aws: 'AWS',
  ci: 'CI job',
  cmtrace: 'Configuration Manager / Intune',
  dotnet: '.NET console',
  envoy: 'Envoy / Istio',
  fluentbit: 'Fluent Bit',
  go: 'Go standard',
  hashicorp: 'HashiCorp (Terraform, Vault)',
  helm: 'Helm 3 debug',
  jenkins: 'Jenkins build',
  pod: 'Kubernetes pod (CRI)',
  bracketed: 'Level first, such as [INFO]',
  audit: 'Linux audit',
  dmesg: 'Linux kernel (dmesg)',
  logfmt: 'logfmt (Helm, Grafana)',
  msbuild: 'MSBuild',
  nginx: 'nginx error',
  npm: 'npm debug',
  octopus: 'Octopus Deploy',
  powershell: 'PowerShell transcript',
  redis: 'Redis',
  ruby: 'Ruby',
  serilog: 'Serilog',
  squid: 'Squid access',
  telegraf: 'Telegraf',
  tomcat: 'Tomcat',
  vscode: 'VS Code',
  msi: 'Windows Installer (MSI)',
  zabbix: 'Zabbix',
  zerolog: 'zerolog (Traefik)',
  iso: 'ISO-dated application',
  plain: 'Plain',
} as const;
export type LogType = keyof typeof LOG_TYPES;

/** Programs that write a type, where its name doesn't say. They can be searched for in the list of types. */
export const SEEN_IN: Partial<Record<LogType, string>> = {
  json: 'Docker, Elasticsearch, etcd, Flux, MongoDB', access: 'Apache, nginx, Traefik', windows: 'IIS, CloudFront, Windows Firewall, CBS',
  aws: 'ALB, Lambda, S3, VPC flow logs', bracketed: 'CoreDNS, Maven', ci: 'GitHub Actions, Azure Pipelines, GitLab', go: 'Packer',
  hashicorp: 'Consul, Nomad, OpenTofu', logfmt: 'Argo CD, Docker, Helm 4, Loki, Prometheus', syslog: 'HAProxy, Puppet, PowerShell on Linux',
  iso: 'Ansible, Chef, Datadog, dpkg, Jenkins, Kafka, MySQL, PostgreSQL, RabbitMQ, Salt, SQL Server, TeamCity',
};

/** How many lines are read to recognise a log. */
export const SAMPLE_LINES = 60;
const MAX_CHARS = 500;
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const TIME = '\\d{2}:\\d{2}:\\d{2}';
const ISO = `\\[?\\d{4}[-/]\\d{2}[-/]\\d{2}[T ]${TIME}`;
/** With a T and a time zone, as most cloud tools write it. */
const ISO_ZONE = `\\d{4}-\\d{2}-\\d{2}T${TIME}(?:\\.\\d{1,9})?(?:Z|[+-]\\d{2}:?\\d{2})`;
const SLASHED = `\\d{4}/\\d{2}/\\d{2} ${TIME}`;
const LEVEL = '(?:TRACE|DEBUG|INFO|WARN|WARNING|ERROR|CRITICAL|FATAL)';
const GUID = '[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}';

/** Files that start with a title. The rest of the file can be anything, so counting lines wouldn't work. */
const TITLES: [LogType, RegExp][] = [
  ['windows', /^#(?:Software|Version|Date): .*\n(?:#.*\n){0,5}#Fields: \S+ \S/],
  ['powershell', /^\*{10,}\n.{0,100}\n[^\n:]{1,40}: \d{14}(?:\n|$)/],
  ['msi', /^=== (?:Verbose )?[Ll]ogging started: \d/],
  ['msbuild', /^(?:.*\n){0,5}Build started \d{1,4}[/.-]\d/],
  ['jenkins', /^Started by .*\n(?:.*\n){0,20}(?:\[Pipeline\] |Building (?:on|in|remotely on) )/],
];

/** Most particular first, since the later ones also match some lines of the earlier ones. */
const SHAPES: [LogType, RegExp][] = [
  // The end of a long line is cut off, so its last bracket can't be looked for.
  ['json', /^(?=.{500}|.*\}\s*$)\{\s*"[^"]+"\s*:/],
  ['access', /^\S+ \S+ [^[]{1,100} ?\[\d{2}\/\w{3}\/\d{4}:\d{2}:\d{2}:\d{2} [+-]\d{4}\] "/],
  ['klog', /^[IWEF]\d{4} \d{2}:\d{2}:\d{2}\.\d+\s+\d+ [^\s\]]+:\d+\]/],
  ['syslog', new RegExp(`^(?:<\\d{1,3}>)?(?:${MONTH} [ \\d]\\d ${TIME} \\S+ \\S+|\\d ${ISO}\\S* \\S+ \\S+)`)],
  // A computer, a program and a colon. After a date with slashes, as Go writes it, that is more likely a sentence.
  ['syslog', new RegExp(`^${ISO}\\S* (?!${LEVEL} |[A-Z]{3} )[\\w.-]+ [\\w./-]+\\[\\d+\\]: `)],
  ['syslog', new RegExp(`^\\[?\\d{4}-\\d{2}-\\d{2}[T ]${TIME}\\S* (?!${LEVEL} |[A-Z]{3} )[\\w.-]+ [\\w./-]+: `)],
  ['windows', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}, (?:Info|Warning|Error)\s+\S/],
  ['windows', /^(?:#(?:Software|Version|Date|Fields): |(?:Information|Warning|Error|Critical|Verbose)\t\d{1,2}\/\d{1,2}\/\d{4} )/],
  ['python', new RegExp(`^${ISO},\\d{3} (?:- )?[\\w.]+ (?:- )?${LEVEL}\\b|^${LEVEL}:[\\w.]+:`)],
  ['log4j', new RegExp(`^${ISO}(?:[.,]\\d{3})?\\]? +(?:\\[[^\\]]+\\] +${LEVEL}\\b|${LEVEL} +(?:\\d+ --- )?\\[)`)],
  ['apache', new RegExp(`^\\[(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) ${MONTH} [ \\d]\\d ${TIME}(?:\\.\\d+)? \\d{4}\\] \\[`)],
  ['apt', /^(?:Start-Date|End-Date): \d{4}-|^(?:Commandline|Requested-By|Install|Reinstall|Upgrade|Downgrade|Remove|Purge): \S/],
  ['aws', new RegExp(`^(?:https?|h2|grpcs|wss?) ${ISO_ZONE} app/\\S+ |^[0-9a-f]{64} \\S+ \\[\\d{2}/\\w{3}/\\d{4}:`)],
  ['aws', new RegExp(`^\\d+ \\S+ eni-[0-9a-f]+ |^version account-id interface-id |^(?:START|END|REPORT) RequestId: ${GUID}|^${ISO_ZONE}\\t${GUID}\\t`)],
  ['ci', new RegExp(`^${ISO_ZONE} (?:##\\[\\w+\\]|\\d{2}[OE][ +])`)],
  ['cmtrace', /^<!\[LOG\[/],
  ['dotnet', /^(?:trce|dbug|info|warn|fail|crit): [\w.`+<>]+\[-?\d+\]\s*$/],
  ['envoy', new RegExp(`^\\[${ISO_ZONE}\\] "[^"]*" \\d{1,3} |^\\[\\d{4}-\\d{2}-\\d{2} ${TIME}\\.\\d{3}\\]\\[\\d+\\]\\[\\w+\\]\\[`)],
  ['fluentbit', new RegExp(`^\\[${SLASHED}(?:\\.\\d+)?\\] \\[ ?(?:trace|debug|info|warn|error)\\] `)],
  ['nginx', new RegExp(`^${SLASHED} \\[\\w+\\] \\d+#\\d+: `)],
  ['hashicorp', new RegExp(`^${ISO_ZONE} \\[(?:TRACE|DEBUG|INFO|WARN|ERROR)\\] +\\S`)],
  ['helm', new RegExp(`^[\\w./-]+\\.go:\\d+: (?:\\d{4}-\\d{2}-\\d{2} ${TIME}[^[]{0,60})?\\[\\w+\\] `)],
  ['pod', new RegExp(`^${ISO_ZONE} (?:stdout|stderr) [FP] `)],
  ['bracketed', new RegExp(`^\\[${LEVEL}\\](?: |$)`)],
  ['audit', /^(?:node=\S+ )?type=\S+ msg=audit\(\d+\.\d+:\d+\): /],
  ['dmesg', /^\[ *\d{1,8}\.\d{6}\] /],
  // At least two pairs, of which one is a level or a time.
  ['logfmt', /^(?=[\w.@-]+=\S)(?=.* [\w.@-]+=)(?=(?:.* )?(?:level|lvl|severity)=["']?[A-Za-z]|(?:.* )?(?:time|ts|t)="?\d{4}-.* msg=)/],
  ['msi', /^(?:MSI \([a-zA-Z]\) \([^)]{1,20}\)|=== |Action (?:start|ended) \d|Property\([A-Z]\): )/],
  ['npm', /^\d+ (?:silly|verbose|http|timing|info|notice|warn|error)(?: |$)/],
  ['octopus', new RegExp(`^\\d{4}-\\d{2}-\\d{2} ${TIME}\\.\\d{4} +\\d+ +\\d+ +(?:TRACE|DEBUG|INFO|WARN|ERROR|FATAL) `)],
  ['octopus', new RegExp(`^${TIME} +(?:Verbose|Info|Highlight|Wait|Warning|Error|Fatal|Planned) +\\||^Task (?:status|queued|started|completed|duration): |^Related IDs: |^\\| {2,}(?:==|Success|Failed|Running|Canceled)`)],
  ['redis', new RegExp(`^(?:\\d+:[XCSM]|\\[\\d+\\]) \\d{1,2} ${MONTH} (?:\\d{4} )?${TIME}\\.\\d{3} [.*#-] `)],
  ['ruby', new RegExp(`^[DIWEFA], \\[\\d{4}-\\d{2}-\\d{2}T${TIME}\\.\\d+ #\\d+\\] +\\w+ -- `)],
  ['serilog', new RegExp(`^(?:\\[${TIME} |\\d{4}-\\d{2}-\\d{2} ${TIME}\\.\\d{3} [+-]\\d{2}:\\d{2} \\[)(?:VRB|DBG|INF|WRN|ERR|FTL)\\] `)],
  ['squid', /^\d{10}\.\d{3} +\d+ \S+ [A-Z_]+\/\d{3} \d+ [A-Z]+ /],
  ['telegraf', new RegExp(`^${ISO_ZONE} [DIWE]! `)],
  ['tomcat', new RegExp(`^\\d{2}-${MONTH}-\\d{4} ${TIME}\\.\\d{3} (?:SEVERE|WARNING|INFO|CONFIG|FINE|FINER|FINEST) \\[`)],
  ['vscode', new RegExp(`^\\d{4}-\\d{2}-\\d{2} ${TIME}\\.\\d{3} \\[(?:trace|debug|info|warning|error)\\] `)],
  ['zabbix', /^\d+:\d{8}:\d{6}\.\d{3} /],
  ['zerolog', new RegExp(`^${ISO_ZONE} (?:TRC|DBG|INF|WRN|ERR|FTL|PNC) `)],
  // Go writes no fraction or six digits.
  ['go', new RegExp(`^${SLASHED}(?:\\.\\d{6})? (?!${LEVEL}\\b)\\S`)],
  ['iso', new RegExp(`^${ISO}`)],
];
const TYPES = [...new Set(SHAPES.map(([type]) => type))];
/** These also match most lines of the others, so they need more than twice as many lines to win. */
const GENERAL: readonly LogType[] = ['go', 'iso'];
/** Some programs indent whole entries. Other indented lines are the rest of a message, such as a stack trace. */
const HEAD = new RegExp(`^(?:\\S| {1,8}(?:${ISO_ZONE} \\[|\\d+:\\d{8}:\\d{6}\\.))`);
/** Lines of a CI job are only told apart from other logs by their markers, which not every line has. */
const CI_LINE = new RegExp(`^${ISO_ZONE} `);

/** Names a log's type from its first lines, and says how much of them it matches, from 0 to 1. */
export function recognise(lines: readonly string[]): { type: LogType; share: number; lines: number } {
  const heads = lines.slice(0, SAMPLE_LINES).filter(l => HEAD.test(l)).map(l => l.trimStart().slice(0, MAX_CHARS));
  const title = TITLES.find(([, shape]) => shape.test(heads.join('\n')));
  if (title) { return { type: title[0], share: 1, lines: heads.length }; }
  const counts = new Map(TYPES.map(type => {
    const shapes = SHAPES.filter(([t]) => t === type).map(([, shape]) => shape);
    return [type, heads.filter(l => shapes.some(s => s.test(l))).length];
  }));
  if (counts.get('ci')) { counts.set('ci', heads.filter(l => CI_LINE.test(l)).length); }
  let best: LogType = 'plain', most = 0;
  for (const [type, count] of counts) {
    if (count > (GENERAL.includes(type) && !GENERAL.includes(best) ? most * 2 : most)) { [best, most] = [type, count]; }
  }
  const share = heads.length ? most / heads.length : 0;
  return share >= 0.3 ? { type: best, share, lines: most } : { type: 'plain', share, lines: most };
}

/** Whether a plain text file with no log-like name is clearly a log. */
export function looksLikeLog(lines: readonly string[]): boolean {
  const { type, share, lines: count } = recognise(lines);
  return type !== 'plain' && count >= 3 && share >= 0.6;
}
