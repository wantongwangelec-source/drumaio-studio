const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('drumaio', {
  getSystemLanguage: () => ipcRenderer.invoke('system-language'),
  readPreferences: () => ipcRenderer.invoke('preferences-read'),
  writePreferences: value => ipcRenderer.invoke('preferences-write', value),
  readUpdateState: () => ipcRenderer.invoke('update-state-read'),
  writeUpdateSettings: value => ipcRenderer.invoke('update-settings-write', value),
  checkUpdates: () => ipcRenderer.invoke('update-check'),
  downloadUpdate: () => ipcRenderer.invoke('update-download'),
  installUpdate: () => ipcRenderer.invoke('update-install'),
  openUpdateRelease: () => ipcRenderer.invoke('update-release-open'),
  onUpdateState: callback => subscribe('update-state', callback),
  onLibraryChanged: callback => subscribe('library-changed', callback),
  retrySetup: () => ipcRenderer.invoke('retry-setup'),
  onSetupStatus: callback => { ipcRenderer.on('setup-status', (_, value) => callback(value)); },
  readAISettings: () => ipcRenderer.invoke('ai-settings-read'),
  writeAISettings: value => ipcRenderer.invoke('ai-settings-write', value),

  // Workspace Live UI Overlay (AffrescoUI-inspired)
  readWorkspaceUI: () => ipcRenderer.invoke('ui-overlay-read'),
  patchWorkspaceUI: (opsOrPayload, optionsOrSummary, maybeSummary) => {
    if (Array.isArray(opsOrPayload)) {
      const opts = typeof optionsOrSummary === 'object' && optionsOrSummary ? optionsOrSummary : {};
      const summary = typeof optionsOrSummary === 'string' ? optionsOrSummary : (opts.summary || maybeSummary);
      return ipcRenderer.invoke('ui-overlay-patch', { ops: opsOrPayload, summary, source: opts.source || 'ui-studio' });
    }
    return ipcRenderer.invoke('ui-overlay-patch', opsOrPayload);
  },
  rollbackWorkspaceUI: revision => ipcRenderer.invoke('ui-overlay-rollback', revision),
  resetWorkspaceUI: () => ipcRenderer.invoke('ui-overlay-reset'),
  onWorkspaceUIChanged: callback => subscribe('workspace-ui-changed', callback),

  // Skills
  listSkills: () => ipcRenderer.invoke('skills-list'),
  readSkill: id => ipcRenderer.invoke('skills-read', id),
  saveUserSkill: payload => ipcRenderer.invoke('skills-save', payload),
  deleteUserSkill: id => ipcRenderer.invoke('skills-delete', id),

  // Agent Policy & Audit
  readAgentPolicy: () => ipcRenderer.invoke('agent-policy-read'),
  writeAgentPolicy: payload => ipcRenderer.invoke('agent-policy-write', payload),
  readAgentAudit: () => ipcRenderer.invoke('agent-audit-read'),

  // Local MCP Server
  readMcpStatus: () => ipcRenderer.invoke('mcp-status-read'),
  toggleMcp: enabled => ipcRenderer.invoke('mcp-toggle', enabled),

  // Built-in Chat Agent & Local CLI Bridge
  readAgentSettings: () => ipcRenderer.invoke('agent-settings-read'),
  writeAgentSettings: patch => ipcRenderer.invoke('agent-settings-write', patch),
  detectLocalClis: () => ipcRenderer.invoke('agent-detect-clis'),
  discoverCliModels: payload => ipcRenderer.invoke('agent-discover-cli-models', payload),
  readCliUsage: payload => ipcRenderer.invoke('agent-read-cli-usage', payload),
  sendAgentMessage: payload => ipcRenderer.invoke('agent-send', payload),
  cancelAgentRun: runId => ipcRenderer.invoke('agent-cancel', runId),
  onAgentEvent: callback => subscribe('agent-event', callback),
  writeClipboardText: text => ipcRenderer.invoke('clipboard-write', String(text ?? '')),
  showNotification: payload => ipcRenderer.invoke('show-notification', payload),

  // Diagnostics (Settings → Diagnostics → Export logs). `send` is fire-and-forget so a
  // crashing renderer never blocks on disk I/O; main rate-limits and trusts only our frame.
  readDiagnosticsInfo: () => ipcRenderer.invoke('diagnostics-info'),
  exportDiagnostics: payload => ipcRenderer.invoke('diagnostics-export', payload || {}),
  readSystemStatus: () => ipcRenderer.invoke('system-status-read'),
  reportRendererError: error => ipcRenderer.send('renderer-error', error),

  // Workbench Command Bus & Interactive Approval
  onWorkbenchCommand: callback => subscribe('workbench-command', callback),
  sendWorkbenchCommandResult: result => ipcRenderer.send('workbench-command-result', result),
  onAgentApprovalRequest: callback => subscribe('agent-approval-request', callback),
  sendAgentApprovalResponse: response => ipcRenderer.send('agent-approval-response', response),
});
