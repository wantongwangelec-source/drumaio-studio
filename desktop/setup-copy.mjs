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
    retry: 'Retry',
    exportLogs: 'Export logs',
    exportLogsDone: 'Logs exported. Send the markdown file to support to help diagnose the problem.',
    exportLogsFailed: 'Could not export logs: ',
    exportLogsUnavailable: 'Exporting logs is only available in the desktop app.',
    logs: 'Log',
    totalProgress: 'Progress',
  };
}
