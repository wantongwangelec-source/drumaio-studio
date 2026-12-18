import { useState } from "react";
import { studioApi, type LibraryRestorePreview } from "../../api/client";
import { tPair, type Lang } from "../../i18n";
import { Button, ModalDialog, Switch } from "../../ui";

export function LibraryBackupPanel({ lang, preferences, onRestore, onClose }: {
  lang: Lang;
  preferences: Record<string, unknown>;
  onRestore: (result: LibraryRestorePreview) => void;
  onClose?: () => void;
}) {
  const [source, setSource] = useState<File>();
  const [preview, setPreview] = useState<LibraryRestorePreview>();
  const [restorePreferences, setRestorePreferences] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  const check = async (file: File, inspect: boolean) => {
    setBusy(true);
    setError("");
    try {
      const result = await studioApi.restoreLibrary(file, inspect);
      setPreview(result);
      if (!inspect) {
        onRestore(restorePreferences ? result : { ...result, preferences: {} });
        onClose?.();
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="wb-practice-form">
      <span>{label("备份包含曲库、媒体、个人采样和显示偏好。", "Backups contain the library, media, custom samples and display preferences.")}</span>
      <div className="wb-practice-row">
        <a className="ui-btn ui-btn-sm primary" data-variant="primary" href={studioApi.libraryBackupUrl(preferences)} download>
          {label("下载曲库备份", "Download library backup")}
        </a>
        <label className="ui-btn ui-btn-sm">
          {label("检查备份文件", "Inspect backup file")}
          <input hidden type="file" accept=".zip" disabled={busy} onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) { setSource(file); setPreview(undefined); void check(file, true); }
          }} />
        </label>
      </div>
      {preview && source && <>
        <p>{label(`${preview.songs.length} 首鼓谱 · ${preview.sampleCount} 个采样`,
          `${preview.songs.length} scores · ${preview.sampleCount} samples`)}</p>
        {preview.songs.length > 0 && <div className="wb-backup-song-list">{preview.songs.join(" · ")}</div>}
        {!!preview.conflicts.length && <p className="wb-error" role="alert">{label("曲库或采样名称冲突", "Library or sample name conflicts")} · {preview.conflicts.join(" · ")}</p>}
        <label className="wb-form-check">
          <Switch
            checked={restorePreferences}
            disabled={busy || !Object.keys(preview.preferences).length}
            onCheckedChange={setRestorePreferences}
          />
          {label("同时应用备份里的偏好", "Apply preferences from the backup")}
        </label>
        <Button variant="primary" disabled={busy || !!preview.conflicts.length}
          onClick={() => void check(source, false)}>{label("恢复到曲库", "Restore to library")}</Button>
      </>}
      {busy && <span role="status">{label("正在处理备份…", "Processing backup…")}</span>}
      {error && <p className="wb-error" role="alert">{error}</p>}
    </div>
  );
}

export function LibraryBackupModal({ lang, preferences, onRestore, onClose }: {
  lang: Lang;
  preferences: Record<string, unknown>;
  onRestore: (result: LibraryRestorePreview) => void;
  onClose: () => void;
}) {
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  return (
    <ModalDialog open title={label("曲库备份", "Library backup")} closeLabel={label("关闭", "Close")}
      onOpenChange={(open) => { if (!open) onClose(); }}>
      <LibraryBackupPanel lang={lang} preferences={preferences} onRestore={onRestore} onClose={onClose} />
    </ModalDialog>
  );
}
