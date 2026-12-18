import { useRef, useState } from "react";
import { X } from "lucide-react";
import type { LoopRange } from "../../../drummer-shared/types/pattern";
import type { LibrarySongItem, SongPayload } from "../../api/client";
import type { PracticeOptions } from "../../audio/engine";
import { tPair, type Lang } from "../../i18n";
import { Badge, Button, Input, ModalDialog, Slider, Switch } from "../../ui";
import { WheelSelect } from "../WheelSelect";

interface PracticeModalProps {
  lang: Lang;
  song: SongPayload;
  practice: PracticeOptions;
  songs: LibrarySongItem[];
  onApply: (settings: PracticeOptions, range: LoopRange | undefined) => void;
  onBpmChange: (bpm: number) => void;
  onClose: () => void;
}

export function PracticeModal({ lang, song, practice, songs, onApply, onBpmChange, onClose }: PracticeModalProps) {
  const [settings, setSettings] = useState<PracticeOptions>(practice);
  const [loopOn, setLoopOn] = useState(Boolean(song.loopRange));
  const [first, setFirst] = useState(String((song.loopRange?.[0] ?? 0) + 1));
  const [last, setLast] = useState(String((song.loopRange?.[1] ?? song.total - 1) + 1));
  const [queueItem, setQueueItem] = useState("");
  const taps = useRef<number[]>([]);
  const rangeValid = Number.isInteger(Number(first)) && Number.isInteger(Number(last)) &&
    Number(first) >= 1 && Number(last) <= song.total && Number(first) <= Number(last);
  const label = (zh: string, en: string) => tPair(lang, zh, en);
  const availableQueueSongs = songs.filter((item) => item.bars && !settings.queue?.includes(item.name));
  const volumePct = Math.round((settings.clickLevel ?? 1) * 100);

  return (
    <ModalDialog
      open
      title={label("练习", "Practice")}
      closeLabel={label("关闭", "Close")}
      onOpenChange={(open) => { if (!open) onClose(); }}
      footer={
        <>
          <Button onClick={onClose}>{label("取消", "Cancel")}</Button>
          <Button
            variant="primary"
            disabled={loopOn && !rangeValid}
            onClick={() => {
              onApply(settings, loopOn ? [Number(first) - 1, Number(last) - 1] : undefined);
              onClose();
            }}
          >
            {label("应用", "Apply")}
          </Button>
        </>
      }
    >
      <div className="wb-practice-modal-body">
        {/* Card 1: Loop bar range or cross-song queue */}
        <div className="wb-practice-card">
          <div className="wb-practice-setting-row">
            <div className="wb-practice-setting-label">
              <strong>{label("循环指定小节", "Loop bar range")}</strong>
              <span className="wb-note">
                {label("开启后仅反复循环选定小节并可逐轮提速", "Repeat a bar slice with optional speed ladder")}
              </span>
            </div>
            <Switch
              checked={loopOn}
              ariaLabel={label("循环指定小节", "Loop bar range")}
              onCheckedChange={setLoopOn}
            />
          </div>

          {loopOn ? (
            <>
              <div className="wb-practice-range-row">
                <label className="wb-form-label">
                  {label("起始小节", "First bar")}
                  <Input
                    type="number"
                    uiSize="sm"
                    min={1}
                    max={song.total}
                    value={first}
                    onChange={(e) => setFirst(e.target.value)}
                  />
                </label>
                <label className="wb-form-label">
                  {label("结束小节", "Last bar")}
                  <Input
                    type="number"
                    uiSize="sm"
                    min={1}
                    max={song.total}
                    value={last}
                    onChange={(e) => setLast(e.target.value)}
                  />
                </label>
              </div>

              <div className="wb-practice-setting-row">
                <span>{label("循环速度阶梯", "Loop speed ladder")}</span>
                <Switch
                  checked={Boolean(settings.speedLadder)}
                  ariaLabel={label("循环速度阶梯", "Loop speed ladder")}
                  onCheckedChange={(checked) =>
                    setSettings({
                      ...settings,
                      speedLadder: checked ? { step: 0.05, every: 2, target: 1.25 } : undefined,
                    })
                  }
                />
              </div>

              {settings.speedLadder && (
                <div className="wb-practice-grid-3">
                  <div className="wb-form-label">
                    <span>{label("每次增加", "Rate increment")}</span>
                    <WheelSelect
                      ariaLabel={label("每次增加", "Rate increment")}
                      value={String(settings.speedLadder.step)}
                      options={[0.025, 0.05, 0.1].map((rate) => ({
                        value: String(rate),
                        label: `${Math.round(rate * 1000) / 10}%`,
                      }))}
                      onChange={(v) =>
                        setSettings({
                          ...settings,
                          speedLadder: { ...settings.speedLadder!, step: Number(v) },
                        })
                      }
                    />
                  </div>
                  <div className="wb-form-label">
                    <span>{label("每几轮", "Every loops")}</span>
                    <WheelSelect
                      ariaLabel={label("每几轮", "Every loops")}
                      value={String(settings.speedLadder.every)}
                      options={[1, 2, 4, 8].map((count) => ({
                        value: String(count),
                        label: String(count),
                      }))}
                      onChange={(v) =>
                        setSettings({
                          ...settings,
                          speedLadder: { ...settings.speedLadder!, every: Number(v) },
                        })
                      }
                    />
                  </div>
                  <div className="wb-form-label">
                    <span>{label("目标速度", "Target rate")}</span>
                    <WheelSelect
                      ariaLabel={label("目标速度", "Target rate")}
                      value={String(settings.speedLadder.target)}
                      options={[0.75, 1, 1.25, 1.5, 2].map((rate) => ({
                        value: String(rate),
                        label: `${Math.round(rate * 100)}%`,
                      }))}
                      onChange={(v) =>
                        setSettings({
                          ...settings,
                          speedLadder: { ...settings.speedLadder!, target: Number(v) },
                        })
                      }
                    />
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="wb-practice-setting-row">
                <span>{label("跨曲练习", "Practice queue")}</span>
                <div className="wb-practice-queue-add">
                  <WheelSelect
                    ariaLabel={label("跨曲练习", "Practice queue")}
                    value={queueItem}
                    disabled={availableQueueSongs.length === 0}
                    options={[
                      { value: "", label: label("选择曲目", "Select a score") },
                      ...availableQueueSongs.map((item) => ({ value: item.name, label: item.name })),
                    ]}
                    onChange={setQueueItem}
                  />
                  <Button
                    size="sm"
                    disabled={!queueItem}
                    onClick={() => {
                      setSettings({ ...settings, queue: [...(settings.queue ?? []), queueItem] });
                      setQueueItem("");
                    }}
                  >
                    {label("加入队列", "Add to queue")}
                  </Button>
                </div>
              </div>

              {!!settings.queue?.length && (
                <>
                  <ol className="wb-practice-queue-list">
                    {settings.queue.map((name, index) => (
                      <li key={name}>
                        <span>{index + 1}. {name}</span>
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={label(`移除 ${name}`, `Remove ${name}`)}
                          onClick={() =>
                            setSettings({
                              ...settings,
                              queue: settings.queue?.filter((_, i) => i !== index),
                            })
                          }
                        >
                          <X size={12} aria-hidden="true" />
                        </Button>
                      </li>
                    ))}
                  </ol>
                  <div className="wb-practice-setting-row">
                    <span>{label("重复播放队列", "Repeat queue")}</span>
                    <Switch
                      checked={settings.repeatQueue ?? false}
                      ariaLabel={label("重复播放队列", "Repeat queue")}
                      onCheckedChange={(checked) => setSettings({ ...settings, repeatQueue: checked })}
                    />
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* Card 2: Count-in & Metronome */}
        <div className="wb-practice-card">
          <div className="wb-practice-setting-row">
            <span>{label("预备拍小节数", "Count-in bars")}</span>
            <WheelSelect
              ariaLabel={label("预备拍小节数", "Count-in bars")}
              value={String(settings.countIn ?? 0)}
              options={[0, 1, 2, 3, 4].map((i) => ({ value: String(i), label: String(i) }))}
              onChange={(v) => setSettings({ ...settings, countIn: Number(v) })}
            />
          </div>

          <div className="wb-practice-setting-row">
            <span>{label("跟奏节拍器", "Playback metronome")}</span>
            <Switch
              checked={settings.metronome ?? false}
              ariaLabel={label("跟奏节拍器", "Playback metronome")}
              onCheckedChange={(checked) => setSettings({ ...settings, metronome: checked })}
            />
          </div>

          {settings.metronome && (
            <>
              <div className="wb-practice-setting-row">
                <span>{label("每拍细分", "Clicks per beat")}</span>
                <WheelSelect
                  ariaLabel={label("每拍细分", "Clicks per beat")}
                  value={String(settings.subdivisions ?? 1)}
                  options={[1, 2, 3, 4].map((i) => ({ value: String(i), label: String(i) }))}
                  onChange={(v) =>
                    setSettings({
                      ...settings,
                      subdivisions: Number(v) as PracticeOptions["subdivisions"],
                    })
                  }
                />
              </div>

              <div className="wb-practice-setting-row">
                <span>{label("断拍（响／静音小节数）", "Gap click (audible / silent bars)")}</span>
                <WheelSelect
                  ariaLabel={label("断拍（响／静音小节数）", "Gap click (audible / silent bars)")}
                  value={settings.gap?.join("/") ?? "1/0"}
                  options={["1/0", "3/1", "2/2", "1/1", "4/4"].map((gap) => ({
                    value: gap,
                    label: gap === "1/0" ? label("关闭断拍", "Off") : gap,
                  }))}
                  onChange={(v) => {
                    const [play, mute] = v.split("/").map(Number);
                    setSettings({ ...settings, gap: [play, mute] });
                  }}
                />
              </div>

              <div className="wb-practice-setting-row">
                <span>{label("拍点力度", "Beat accents")}</span>
                <div className="wb-practice-accents" role="group" aria-label={label("拍点力度", "Beat accents")}>
                  {Array.from({ length: song.meter[0] }, (_, beat) => {
                    const accent = settings.accents?.[beat] ?? (beat === 0 ? 2 : 1);
                    const desc = [label("静音", "Silent"), label("普通", "Normal"), label("重音", "Accented")][accent];
                    return (
                      <Button
                        key={beat}
                        size="xs"
                        variant={accent === 2 ? "primary" : "default"}
                        aria-label={`${beat + 1} · ${desc}`}
                        title={desc}
                        onClick={() => {
                          const next = Array.from({ length: song.meter[0] }, (_, i) => settings.accents?.[i] ?? (i === 0 ? 2 : 1));
                          next[beat] = accent === 0 ? 2 : accent === 2 ? 1 : 0;
                          setSettings({ ...settings, accents: next });
                        }}
                      >
                        {accent === 0 ? "–" : beat + 1}
                      </Button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          <div className="wb-practice-setting-row">
            <span>{label("节拍器音量", "Click volume")}</span>
            <div className="wb-practice-volume">
              <Slider
                ariaLabel={label("节拍器音量", "Click volume")}
                min={0}
                max={100}
                step={5}
                value={volumePct}
                onValueChange={(v) => setSettings({ ...settings, clickLevel: v / 100 })}
              />
              <span className="wb-practice-vol-pct">{volumePct}%</span>
            </div>
          </div>
        </div>

        {/* Card 3: Tap tempo */}
        <div className="wb-practice-card">
          <div className="wb-practice-setting-row">
            <div className="wb-practice-setting-label wb-practice-tempo-info">
              <span>{label("当前速度", "Current tempo")}</span>
              <Badge>{song.bpm} BPM</Badge>
            </div>
            <Button
              size="sm"
              onClick={() => {
                const now = performance.now();
                const end = taps.current.at(-1);
                taps.current = end !== undefined && now - end < 2000 ? [...taps.current.slice(-7), now] : [now];
                const [firstTap] = taps.current;
                if (now > firstTap) {
                  onBpmChange(Math.min(300, Math.max(20, Math.round(60000 * (taps.current.length - 1) / (now - firstTap)))));
                }
              }}
            >
              {label("点按测速度", "Tap tempo")}
            </Button>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
