import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Music2, Play, Plus, Square } from "lucide-react";
import type { TimeSignature } from "../../../drummer-shared/types/pattern";
import { sixteenthSteps } from "../../../drummer-shared/domain/meter";
import { barNotationDynamics } from "../../../drummer-shared/utils/notationDynamics";
import { VexFlowStave } from "../../../drummer-shared/components/VexFlowStave/VexFlowStave";
import { studioApi, type RhythmPack, type SongPayload } from "../../api/client";
import type { PlaybackState } from "../../audio/engine";
import { tPair, type Lang } from "../../i18n";
import { Badge, Button, Input, ModalDialog } from "../../ui";
import { METER_BEATS, METER_NOTE_VALUES } from "../MeterPopover";
import { WheelSelect } from "../WheelSelect";

function sanitizeScoreName(raw: string): string {
  return raw.replace(/[<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim();
}

export function DraftModal({
  lang,
  locale,
  onCreated,
  onPreview,
  onStopPreview,
  onClose,
}: {
  lang: Lang;
  locale: string;
  onCreated: (name: string) => void;
  onPreview: (song: SongPayload, onTick?: (state: PlaybackState) => void) => void;
  onStopPreview: () => void;
  onClose: () => void;
}) {
  // Top section: Blank score single-row state
  const [blankName, setBlankName] = useState("");
  const [bars, setBars] = useState("4");
  const [meter, setMeter] = useState<TimeSignature>([4, 4]);

  // Bottom section: Multi-layer Built-in Rhythms browser + live VexFlow preview state
  const [packs, setPacks] = useState<RhythmPack[]>([]);
  const [packsLoading, setPacksLoading] = useState(true);
  const [packId, setPackId] = useState("");
  const [chapterId, setChapterId] = useState("");
  const [rhythmId, setRhythmId] = useState("");
  const [rhythmCustomName, setRhythmCustomName] = useState("");
  const [previewSong, setPreviewSong] = useState<SongPayload | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [playingRhythmId, setPlayingRhythmId] = useState<string | null>(null);
  const [previewCursorCell, setPreviewCursorCell] = useState<number | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const previewSeq = useRef(0);
  const previewCache = useRef<Map<string, SongPayload>>(new Map());
  const label = (zh: string, en: string) => tPair(lang, zh, en);

  const stopAudioPreview = useCallback(() => {
    previewSeq.current++;
    setPlayingRhythmId(null);
    setPreviewCursorCell(null);
    onStopPreview();
  }, [onStopPreview]);

  // Load rhythm packs immediately on open so the bottom zone is ready right away.
  useEffect(() => {
    let active = true;
    setPacksLoading(true);
    void studioApi
      .listRhythmPacks(locale)
      .then((list) => {
        if (!active) return;
        setPacks(list);
        setPacksLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(String(err));
        setPacksLoading(false);
      });
    return () => {
      active = false;
    };
  }, [locale]);

  useEffect(() => () => {
    previewSeq.current++;
    onStopPreview();
  }, [onStopPreview]);

  const pack = packs.find((item) => item.id === packId) ?? packs[0];
  const chapter = pack?.chapters.find((item) => item.id === chapterId) ?? pack?.chapters[0];
  const rhythm = chapter?.items.find((item) => item.id === rhythmId) ?? chapter?.items[0];
  const totalRhythmCount = useMemo(
    () => packs.reduce((sum, p) => sum + p.chapters.reduce((cs, c) => cs + c.items.length, 0), 0),
    [packs],
  );

  // Fetch & cache 1-bar VexFlow preview whenever selected rhythm changes.
  useEffect(() => {
    if (!rhythm) {
      setPreviewSong(null);
      return;
    }
    const cacheKey = `${locale}:${rhythm.id}`;
    const cached = previewCache.current.get(cacheKey);
    if (cached) {
      setPreviewSong(cached);
      setPreviewLoading(false);
      return;
    }
    const seq = ++previewSeq.current;
    setPreviewLoading(true);
    void studioApi
      .previewRhythm(rhythm.id, locale)
      .then((song) => {
        previewCache.current.set(cacheKey, song);
        if (seq === previewSeq.current) {
          setPreviewSong(song);
          setPreviewLoading(false);
        }
      })
      .catch((err) => {
        if (seq === previewSeq.current) {
          setError(String(err));
          setPreviewLoading(false);
        }
      });
  }, [locale, rhythm]);

  const previewDynamics = useMemo(() => {
    if (!previewSong?.dynamics.length) return [];
    return barNotationDynamics(
      previewSong.dynamics,
      0,
      previewSong.cellsPerBar,
      sixteenthSteps(previewSong.meter),
    );
  }, [previewSong]);

  const beatOptions = useMemo(() => METER_BEATS.map((b) => ({ value: b, label: b })), []);
  const beatValueOptions = useMemo(() => METER_NOTE_VALUES.map((v) => ({ value: v, label: v })), []);

  const barsNum = Number(bars);
  const blankValid = Boolean(sanitizeScoreName(blankName)) && Number.isInteger(barsNum) && barsNum >= 1 && barsNum <= 256;
  const rhythmDraftName = sanitizeScoreName(rhythmCustomName || rhythm?.name || "");

  const submitBlank = async () => {
    const cleanName = sanitizeScoreName(blankName);
    if (!cleanName || !Number.isInteger(barsNum) || barsNum < 1 || barsNum > 256 || busy) return;
    stopAudioPreview();
    setBusy(true);
    setError("");
    try {
      const result = await studioApi.createDraft({
        name: cleanName,
        bars: barsNum,
        meter,
        lang: locale,
        rhythmId: undefined,
      });
      onCreated(result.name);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const submitRhythm = async (target = rhythm) => {
    const targetName = sanitizeScoreName((target?.id === rhythm?.id ? rhythmCustomName : "") || target?.name || "");
    if (!target || !targetName || busy) return;
    stopAudioPreview();
    setBusy(true);
    setError("");
    try {
      const result = await studioApi.createDraft({
        name: targetName,
        bars: target.bars,
        meter: target.timeSignature,
        lang: locale,
        rhythmId: target.id,
      });
      onCreated(result.name);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const togglePlayPreview = () => {
    if (!rhythm) return;
    if (playingRhythmId === rhythm.id) {
      stopAudioPreview();
      return;
    }
    const startWithSong = (song: SongPayload) => {
      setPlayingRhythmId(rhythm.id);
      onPreview(song, (state) => {
        setPreviewCursorCell(state.playing ? state.cellIndex : null);
      });
    };
    if (previewSong) {
      startWithSong(previewSong);
      return;
    }
    const seq = ++previewSeq.current;
    void studioApi
      .previewRhythm(rhythm.id, locale)
      .then((song) => {
        previewCache.current.set(`${locale}:${rhythm.id}`, song);
        if (seq === previewSeq.current) {
          setPreviewSong(song);
          startWithSong(song);
        }
      })
      .catch((err) => {
        if (seq === previewSeq.current) setError(String(err));
      });
  };

  const isPlayingCurrent = Boolean(rhythm && playingRhythmId === rhythm.id);

  return (
    <ModalDialog
      open
      wide
      className="wb-draft-modal"
      title={label("新建鼓谱", "New score")}
      closeLabel={label("关闭", "Close")}
      onOpenChange={(open) => {
        if (!open && !busy) {
          stopAudioPreview();
          onClose();
        }
      }}
    >
      <div className="wb-draft-layout">
        {/* Top Zone: Blank Score — all controls cleanly aligned in a single top row */}
        <section className="wb-draft-section wb-draft-blank-section" aria-label={label("空白新谱", "Blank score")}>
          <div className="wb-draft-section-head">
            <span className="wb-draft-section-title">
              <Plus size={14} aria-hidden="true" />
              <span>{label("空白新谱", "Blank score")}</span>
            </span>
            <span className="wb-note">
              {label("输入名称、小节数与拍号即可快速开写", "Set a title, bar count, and meter to start from scratch")}
            </span>
          </div>
          <div className="wb-draft-blank-row">
            <Input
              uiSize="sm"
              className="wb-draft-blank-name"
              value={blankName}
              maxLength={120}
              disabled={busy}
              aria-label={label("鼓谱名称", "Score name")}
              placeholder={label("输入鼓谱名称…", "Score name…")}
              onChange={(e) => setBlankName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && blankValid && !busy) void submitBlank();
              }}
            />
            <label className="wb-draft-inline-field">
              <span>{label("小节", "Bars")}</span>
              <Input
                type="number"
                uiSize="sm"
                className="wb-draft-bars-input"
                min={1}
                max={256}
                disabled={busy}
                value={bars}
                onChange={(e) => setBars(e.target.value)}
              />
            </label>
            <div className="wb-draft-inline-field" role="group" aria-label={label("拍号", "Time signature")}>
              <span>{label("拍号", "Meter")}</span>
              <WheelSelect
                className="wb-draft-meter-wheel"
                ariaLabel={label("拍数", "Beats")}
                value={String(meter[0])}
                disabled={busy}
                options={beatOptions}
                onChange={(v) => setMeter([Number(v), meter[1]])}
              />
              <span className="wb-draft-meter-sep" aria-hidden="true">/</span>
              <WheelSelect
                className="wb-draft-meter-wheel"
                ariaLabel={label("音值", "Beat value")}
                value={String(meter[1])}
                disabled={busy}
                options={beatValueOptions}
                onChange={(v) => setMeter([meter[0], Number(v)])}
              />
            </div>
            <Button
              size="sm"
              variant="primary"
              className="wb-draft-blank-submit"
              disabled={busy || !blankValid}
              onClick={() => void submitBlank()}
            >
              <Plus size={13} aria-hidden="true" />
              {label("创建空白谱", "Create blank")}
            </Button>
          </div>
        </section>

        {/* Bottom Zone: Built-in Rhythms — Drummer-style multi-layer Tabs + Live VexFlow Score Preview */}
        <section className="wb-draft-section wb-draft-rhythm-section" aria-label={label("内置节奏", "Built-in rhythms")}>
          <div className="wb-draft-section-head">
            <span className="wb-draft-section-title">
              <Music2 size={14} aria-hidden="true" />
              <span>{label("内置节奏", "Built-in rhythms")}</span>
              {totalRhythmCount > 0 && (
                <Badge variant="primary">
                  {label(`${totalRhythmCount} 条`, `${totalRhythmCount}`)}
                </Badge>
              )}
            </span>
            <span className="wb-note">
              {label("按节奏包与章节筛选，实时查看鼓谱并试听", "Browse by pack and chapter with live drum notation preview")}
            </span>
          </div>

          {packsLoading ? (
            <div className="wb-draft-empty" role="status">
              <Loader2 size={15} className="wb-spin" aria-hidden="true" />
              <span>{label("正在加载内置节奏库…", "Loading built-in rhythms…")}</span>
            </div>
          ) : packs.length === 0 ? (
            <div className="wb-draft-empty">
              <span>{label("暂无可用内置节奏", "No built-in rhythms available")}</span>
            </div>
          ) : (
            <>
              {/* Layer 1 Tabs: Rhythm Packs */}
              <div
                className="wb-draft-pack-tabs"
                role="tablist"
                aria-label={label("节奏包", "Packs")}
              >
                {packs.map((p) => {
                  const selected = p.id === pack?.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      className={`wb-draft-pack-tab ${selected ? "is-active" : ""}`}
                      onClick={() => {
                        if (p.id === pack?.id) return;
                        stopAudioPreview();
                        setPackId(p.id);
                        setChapterId("");
                        setRhythmId("");
                        setRhythmCustomName("");
                      }}
                    >
                      {p.name}
                    </button>
                  );
                })}
              </div>

              {/* Layer 2 Tabs: Chapters within Active Pack */}
              {pack && (
                <div
                  className="wb-draft-chapter-tabs"
                  role="tablist"
                  aria-label={label("章节", "Chapters")}
                >
                  {pack.chapters.map((ch) => {
                    const selected = ch.id === chapter?.id;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        className={`wb-draft-chapter-tab ${selected ? "is-active" : ""}`}
                        onClick={() => {
                          if (ch.id === chapter?.id) return;
                          stopAudioPreview();
                          setChapterId(ch.id);
                          setRhythmId("");
                          setRhythmCustomName("");
                        }}
                      >
                        <span>{ch.name}</span>
                        <span className="wb-draft-chapter-count">{ch.items.length}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Rhythm Selector Grid */}
              {chapter && (
                <div
                  className="wb-draft-rhythm-grid"
                  role="listbox"
                  aria-label={label("节奏列表", "Rhythm list")}
                >
                  {chapter.items.map((item) => {
                    const selected = item.id === rhythm?.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        className={`wb-draft-rhythm-card ${selected ? "is-selected" : ""}`}
                        onClick={() => {
                          if (item.id === rhythm?.id) return;
                          stopAudioPreview();
                          setRhythmId(item.id);
                          setRhythmCustomName("");
                        }}
                        onDoubleClick={() => {
                          if (!busy) {
                            setRhythmId(item.id);
                            void submitRhythm(item);
                          }
                        }}
                      >
                        <span className="wb-draft-rhythm-card-title" title={item.name}>
                          {item.name}
                        </span>
                        <span className="wb-draft-rhythm-card-meta">
                          {item.timeSignature.join("/")} · {item.bpm} BPM · {item.bars}{label("小节", " bars")}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Live Drum Notation Preview + Audition + Create Bar */}
              {rhythm && (
                <div className="wb-draft-preview-card">
                  <div className="wb-draft-preview-head">
                    <div className="wb-draft-preview-info">
                      <strong className="wb-draft-preview-title" title={rhythm.name}>
                        {rhythm.name}
                      </strong>
                      <div className="wb-draft-preview-badges">
                        <Badge mono>{rhythm.timeSignature.join("/")}</Badge>
                        <Badge mono>{rhythm.bpm} BPM</Badge>
                        <Badge>{rhythm.bars} {label("小节", "bars")}</Badge>
                      </div>
                    </div>
                    <div className="wb-draft-preview-actions">
                      <Input
                        uiSize="sm"
                        className="wb-draft-rhythm-name-input"
                        value={rhythmCustomName}
                        maxLength={120}
                        disabled={busy}
                        aria-label={label("自定义曲库名称（可选）", "Custom library name (optional)")}
                        placeholder={rhythm.name}
                        onChange={(e) => setRhythmCustomName(e.target.value)}
                      />
                      <Button
                        size="sm"
                        variant={isPlayingCurrent ? "accent" : "default"}
                        disabled={busy || previewLoading}
                        onClick={togglePlayPreview}
                      >
                        {isPlayingCurrent ? (
                          <>
                            <Square size={12} aria-hidden="true" />
                            {label("停止", "Stop")}
                          </>
                        ) : (
                          <>
                            <Play size={12} aria-hidden="true" />
                            {label("试听", "Preview")}
                          </>
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy || !rhythmDraftName}
                        onClick={() => void submitRhythm()}
                      >
                        {label("使用此节奏创建", "Create from rhythm")}
                      </Button>
                    </div>
                  </div>
                  <div className="wb-draft-preview-stave">
                    {previewLoading && !previewSong ? (
                      <div className="wb-draft-preview-loading" role="status">
                        <Loader2 size={14} className="wb-spin" aria-hidden="true" />
                        <span>{label("正在渲染鼓谱预览…", "Rendering drum score preview…")}</span>
                      </div>
                    ) : previewSong ? (
                      <>
                        {rhythm.bars > 1 && (
                          <div className="wb-note" style={{ marginBottom: 4 }}>
                            {label("第 1 小节预览", "Bar 1 preview")}
                          </div>
                        )}
                        <VexFlowStave
                          barGrid={previewSong.grid.map((row) => row.slice(0, previewSong.cellsPerBar))}
                          drums={previewSong.drums}
                          timeSignature={previewSong.meter}
                          tuplets={previewSong.bars[0]?.tuplets}
                          cellTechniques={previewSong.bars[0]?.cellTechniques}
                          sticking={previewSong.bars[0]?.sticking}
                          dynamics={previewDynamics}
                          cellsPerBar={previewSong.cellsPerBar}
                          cursorCell={isPlayingCurrent ? previewCursorCell : null}
                          width={760}
                          height={146}
                          showClef
                          showTimeSignature
                          spacingMode="natural"
                        />
                      </>
                    ) : null}
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {error && (
          <p className="wb-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </ModalDialog>
  );
}
