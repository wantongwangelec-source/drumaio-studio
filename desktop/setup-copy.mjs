/** Follow the first OS preferred language, rather than displaying translations together. */
export function systemLanguage(preferred = [], fallback = 'en') {
  return /^zh(?:-|$)/i.test(preferred[0] || fallback) ? 'zh' : 'en';
}
export function setupCopy(language) {
  const isZh = /^zh(?:-|$)/i.test(String(language || ''));
  return isZh ? {
    heading: '正在初始化运行环境',
    description: '依赖与模型缓存保存于本机固定目录，后续启动将直接复用。',
    launchStatus: '正在启动工作台…',
    starting: '正在唤醒启动器…',
    preparing: '正在下载并同步运行依赖…',
    repairing: '正在校验并修复环境依赖…',
    opening: '正在拉起后台引擎并进入工作台…',
    failed: '环境初始化失败，请查看日志后重试。',
    stopped: '后台服务意外退出，请重试。',
    timeout: '后台服务启动超时，请重试。',
    retrying: '正在重新尝试初始化…',
    recovering: '正在恢复分析，请稍候…',
    unsupportedMacOS: '当前系统为 macOS {currentMacOS}，Drumaio Studio 需要 macOS {minMacOS}（Ventura）或更高版本。请升级系统后重试。',
    wheelPlatformMismatch: '运行依赖{packageNamePart}缺少适用于当前系统的安装包：{requiredPart}{currentPart}。请升级系统或导出日志反馈给支持人员。',
    lowMemoryTotal: '检测到本机内存较低（{totalMemGiB} GiB）。音频分离与转录可能较慢或触发分块安全模式，建议先关闭占用较大的应用。',
    lowMemoryAvailable: '当前可用内存较低（约 {availableMemGiB} GiB）。建议先关闭占用较大的应用以减少初始化或转录中断风险。',
    dismissNotice: '关闭提示',
    retry: '重新加载',
    exportLogs: '导出日志',
    exportLogsDone: '日志已导出，可发送给支持人员协助排查。',
    exportLogsFailed: '日志导出失败：',
    exportLogsUnavailable: '日志导出仅在桌面应用中可用。',
    logs: '运行日志',
    totalProgress: '总进度',
  } : {
    heading: 'Preparing Workbench Environment',
    description: 'Dependencies and model caches are stored in a shared local folder for instant reuse.',
    launchStatus: 'Starting workbench…',
    starting: 'Booting launcher…',
    preparing: 'Downloading and syncing dependencies…',
    repairing: 'Verifying and repairing runtime…',
    opening: 'Starting engine and opening workbench…',
    failed: 'Environment setup failed. Inspect the log and retry.',
    stopped: 'The backend stopped unexpectedly. Please retry.',
    timeout: 'The backend took too long to start. Please retry.',
    retrying: 'Retrying setup…',
    recovering: 'Recovering the analysis, please wait…',
    unsupportedMacOS: 'macOS {currentMacOS} is not supported. Drumaio Studio requires macOS {minMacOS} (Ventura) or newer. Please upgrade macOS and try again.',
    wheelPlatformMismatch: 'A runtime dependency{packageNamePart} has no compatible package for this platform: {requiredPart}{currentPart}. Please upgrade your OS or export logs for support.',
    lowMemoryTotal: 'Low system memory detected ({totalMemGiB} GiB). Audio separation and transcription may be slower or use chunked safe mode; closing heavy apps is recommended.',
    lowMemoryAvailable: 'Low available memory (about {availableMemGiB} GiB). Consider closing heavy apps to avoid interruptions during setup or transcription.',
    dismissNotice: 'Dismiss',
    retry: 'Retry',
    exportLogs: 'Export logs',
    exportLogsDone: 'Logs exported. Send the markdown file to support to help diagnose the problem.',
    exportLogsFailed: 'Could not export logs: ',
    exportLogsUnavailable: 'Exporting logs is only available in the desktop app.',
    logs: 'Log',
    totalProgress: 'Progress',
  };
}

export function formatSetupTemplate(template, meta = {}, isZh = false) {
  if (typeof template !== 'string') return '';
  const pkg = meta?.packageName ? (isZh ? `（${meta.packageName}）` : ` (${meta.packageName})`) : '';
  const req = meta?.requiredPlatform
    ? (isZh ? `需要 ${meta.requiredPlatform}` : `requires ${meta.requiredPlatform}`)
    : (isZh ? '与当前系统不兼容' : 'is incompatible with this system');
  const cur = meta?.currentPlatform ? (isZh ? `（当前为 ${meta.currentPlatform}）` : ` (current: ${meta.currentPlatform})`) : '';
  const values = {
    currentMacOS: meta?.currentMacOS ?? '',
    minMacOS: meta?.minMacOS ?? 13,
    packageNamePart: pkg,
    requiredPart: req,
    currentPart: cur,
    totalMemGiB: meta?.totalMemGiB ?? 8,
    availableMemGiB: meta?.availableMemGiB ?? '<2',
  };
  return template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ''));
}
