import { call } from "@decky/api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../Input";
import type { Input } from "../Input";
import type { TextRegion } from "../TextRecognizer";
import { reflowStudyText, segmentText } from "./segmentText";
import type { StudySegment } from "./segmentText";
import { findInitialStudyRegion } from "./subtitlePriority";
import { sortStudyRegions, type StudyRegionOrder } from "./studyRegionOrder";
import { useStudyTranslation } from "./useStudyTranslation";
import { translateStudyTexts } from "./studyTranslationCache";
import { StudyWordPopover } from "./StudyWordPopover";
import { findVerticalStudyPart } from "./studyNavigation";
import { placeStudyPanel, STUDY_PANEL_MARGIN } from "./studyPanelPlacement";
import type { LearnWordLayout } from "./wordLayout";
import type { PhraseView } from "../phrases/phraseSegments";

export interface LearnControls {
    dismiss: () => void;
    subscribeToStudyButtons: Input['subscribeToStudyButtons'];
    translateRegions: (regions: TextRegion[], targetLanguage: string) => Promise<string[]>;
}

interface LearnOverlayProps extends LearnControls {
    regions: TextRegion[];
    targetLanguage: string;
    game: string;
    captureId: string;
    wordLayout: LearnWordLayout;
    regionOrder: StudyRegionOrder;
    captureHeight: number;
    phraseView: PhraseView | null;
    widthFactor: number;
    heightFactor: number;
    imageHeight: number;
    captureWidth: number;
}

interface DictionarySelection {
    source: string;
    quote: string;
}

function dictionaryKey(source: string, quote: string): string {
    return JSON.stringify([quote, source]);
}

function findSelectedPartIndex(parts: readonly StudySegment[], start: number): number {
    return Math.max(0, parts.findIndex(part => part.start <= start && start < part.start + part.text.length));
}

export function LearnOverlay({
    regions: recognizedRegions, targetLanguage, game, captureId, wordLayout, regionOrder, phraseView, widthFactor, heightFactor, imageHeight, captureWidth, captureHeight,
    dismiss, subscribeToStudyButtons, translateRegions,
}: LearnOverlayProps) {
    const regions = useMemo(() => regionOrder === "longest"
        ? sortStudyRegions(recognizedRegions) : recognizedRegions, [recognizedRegions, regionOrder]);
    const [selection, setSelection] = useState(() => ({
        region: regionOrder === "subtitles" ? findInitialStudyRegion(regions, captureWidth, captureHeight) : 0,
        partStart: 0,
        words: true,
    }));
    const [dictionarySelection, setDictionarySelection] = useState<Map<string, DictionarySelection>>(() => new Map());
    const [saveFocused, setSaveFocused] = useState(false);
    const [saving, setSaving] = useState(false);
    const [saveMessage, setSaveMessage] = useState("");
    const savePending = useRef(false);
    const saveButton = useRef<HTMLButtonElement>(null);
    const requests = useRef(new Map<string, Promise<string>>());
    const studyText = useRef<HTMLDivElement>(null);
    const translationViewport = useRef<HTMLDivElement>(null);
    const selectedPart = useRef<HTMLButtonElement>(null);
    const [translationScrollable, setTranslationScrollable] = useState(false);

    const region = regions[selection.region];
    const phraseMatches = phraseView?.extractions?.find(extraction => extraction.text === region.text)?.phrases;
    const segments = useMemo(() => segmentText(region.text, selection.words, phraseMatches), [region.text, selection.words, phraseMatches]);
    const parts = useMemo(() => segments.filter(segment => segment.selectable), [segments]);
    const sources = useMemo(() => [...new Set(parts.map(part => part.text))], [parts]);
    const targetConfigured = !!targetLanguage && targetLanguage !== 'en';
    const selectedIndex = findSelectedPartIndex(parts, selection.partStart);
    const selectedSegment = parts[selectedIndex];
    const selectedWord = selection.words ? selectedSegment?.text : undefined;
    const activeLayout = selection.words ? wordLayout : undefined;
    const panel = placeStudyPanel({
        left: region.rect.left * widthFactor, top: region.rect.top * heightFactor,
        right: region.rect.right * widthFactor, bottom: region.rect.bottom * heightFactor,
    }, captureWidth * widthFactor, imageHeight);

    const requestTexts = useCallback((texts: readonly string[]) =>
        translateStudyTexts(requests.current, targetLanguage, texts,
            missing => translateRegions(missing.map(text => ({ ...region, text })), targetLanguage)),
    [region, targetLanguage, translateRegions]);

    const requestText = useCallback(async (text: string) => {
        const [translation] = await requestTexts([text]);
        return translation;
    }, [requestTexts]);

    const requestWords = useCallback(async (words: readonly string[]) => {
        const translations = await requestTexts(words);
        return new Map(words.map((word, index) => [word, translations[index]]));
    }, [requestTexts]);

    const blockTranslation = useStudyTranslation(targetConfigured ? region.text : null, requestText, 120);
    const canTranslateWords = targetConfigured && blockTranslation.value.status === "ready" && phraseView?.extractions !== null;
    const wordTranslation = useStudyTranslation(
        canTranslateWords && activeLayout !== "interlinear" ? selectedWord ?? null : null,
        requestText,
        250,
    );
    const interlinearTranslation = useStudyTranslation(
        canTranslateWords && activeLayout === "interlinear" && sources.length ? sources : null,
        requestWords,
        180,
    );
    const individualWordVisible = !!selectedWord && targetConfigured && blockTranslation.value.status !== "error";
    const showPopover = individualWordVisible && activeLayout === "popover";
    const showGlosses = targetConfigured && activeLayout === "interlinear";
    const interlinearError = showGlosses && interlinearTranslation.value.status === "error"
        ? interlinearTranslation.value.message : null;
    const failedTranslation = blockTranslation.value.status === "error" ? blockTranslation
        : interlinearError ? interlinearTranslation
        : individualWordVisible && activeLayout !== "interlinear" && wordTranslation.value.status === "error"
            ? wordTranslation : null;

    function toggleDictionaryWord(segment: StudySegment) {
        setSaveFocused(false);
        setSelection(previous => ({ ...previous, partStart: segment.start }));
        if (!targetConfigured || savePending.current) return;

        setSaveMessage("");
        const key = dictionaryKey(segment.text, region.text);
        setDictionarySelection(previous => {
            const next = new Map(previous);
            if (next.has(key)) next.delete(key);
            else next.set(key, { source: segment.text, quote: region.text });
            return next;
        });
    }

    async function saveDictionarySelection() {
        if (savePending.current || !dictionarySelection.size || !targetConfigured) return;
        savePending.current = true;
        setSaving(true);
        setSaveMessage("");
        try {
            const words = [...dictionarySelection.values()];
            const translations = await requestTexts(words.map(word => word.source));
            const entries = words.map((word, index) => {
                const translation = distinctTranslation(translations[index]?.trim(), word.source);
                if (!translation) throw new Error(`No translation for “${word.source}”.`);
                return { ...word, translation };
            });
            await call<[typeof entries, string, string, string], void>(
                "save_dictionary_words", entries, targetLanguage, game, captureId,
            );
            setDictionarySelection(new Map());
            setSaveFocused(false);
            setSaveMessage("Saved to dictionary.");
        } catch (error) {
            setSaveMessage(error instanceof Error ? error.message : "Could not save to dictionary.");
        } finally {
            savePending.current = false;
            setSaving(false);
        }
    }

    function selectRegion(index: number) {
        setSaveFocused(false);
        setSelection(previous => ({ ...previous, region: index, partStart: 0 }));
    }

    function moveRegion(delta: number) {
        setSaveFocused(false);
        if (regions.length < 2) return;
        setSelection(previous => ({
            ...previous,
            region: (previous.region + delta + regions.length) % regions.length,
            partStart: 0,
        }));
    }

    function movePart(delta: -1 | 1, vertical = false) {
        if (saveFocused) {
            if (vertical && delta < 0) setSaveFocused(false);
            return;
        }
        if (!parts.length) return;
        const positions = vertical
            ? Array.from(studyText.current?.querySelectorAll("button") ?? [], button => button.getBoundingClientRect())
            : [];
        if (vertical && delta > 0 && dictionarySelection.size &&
            findVerticalStudyPart(positions, selectedIndex, delta) === selectedIndex) {
            setSaveFocused(true);
            return;
        }
        setSelection(previous => {
            if (previous.region !== selection.region || previous.words !== selection.words) return previous;
            const current = findSelectedPartIndex(parts, previous.partStart);
            const next = vertical
                ? findVerticalStudyPart(positions, current, delta)
                : Math.max(0, Math.min(current + delta, parts.length - 1));
            return next === current ? previous : { ...previous, partStart: parts[next].start };
        });
    }

    function toggleWords() {
        setSaveFocused(false);
        setSelection(previous => ({ ...previous, words: !previous.words, partStart: 0 }));
    }

    function scrollTranslation(direction: -1 | 1) {
        const viewport = translationViewport.current;
        if (viewport) viewport.scrollTop += direction * Math.ceil(viewport.clientHeight * 0.8);
    }

    function translationText(value: typeof blockTranslation.value, source: string): string {
        switch (value.status) {
            case "loading": return "Translating…";
            case "error": return value.message;
            case "ready": return distinctTranslation(value.data, source) || "No distinct translation returned.";
        }
    }

    function distinctTranslation(text: string | undefined, source: string): string | undefined {
        return text && text !== source.trim() ? text : undefined;
    }

    function glossFor(word: string): string {
        if (blockTranslation.value.status === "error" || interlinearTranslation.value.status === "error") return "—";
        if (interlinearTranslation.value.status === "loading") return "…";
        return distinctTranslation(interlinearTranslation.value.data.get(word), word) ?? "—";
    }

    const fullTranslation = targetConfigured
        ? reflowStudyText(translationText(blockTranslation.value, region.text))
        : "Choose a translation language other than English in the Translation tab.";

    const handleButton = useRef<(button: Button) => void>(() => {});
    handleButton.current = button => {
        switch (button) {
            case Button.L1: moveRegion(-1); break;
            case Button.R1: moveRegion(1); break;
            case Button.L2: scrollTranslation(-1); break;
            case Button.R2: scrollTranslation(1); break;
            case Button.DPAD_UP: movePart(-1, true); break;
            case Button.DPAD_DOWN: movePart(1, true); break;
            case Button.DPAD_LEFT: movePart(-1); break;
            case Button.DPAD_RIGHT: movePart(1); break;
            case Button.A:
                if (saveFocused) void saveDictionarySelection();
                else if (failedTranslation) failedTranslation.retry();
                else if (selectedSegment) toggleDictionaryWord(selectedSegment);
                break;
            case Button.Y: void saveDictionarySelection(); break;
            case Button.X: toggleWords(); break;
        }
    };

    useEffect(() => subscribeToStudyButtons((button, pressed) => {
        if (pressed) handleButton.current(button);
    }), [subscribeToStudyButtons]);

    useEffect(() => {
        if (saveFocused) saveButton.current?.scrollIntoView?.({ block: "nearest" });
    }, [saveFocused]);

    useEffect(() => {
        selectedPart.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }, [selection.region, selectedIndex, selectedSegment, activeLayout, interlinearTranslation.value.status]);

    useEffect(() => {
        if (translationViewport.current) translationViewport.current.scrollTop = 0;
    }, [selection.region, targetLanguage]);

    useEffect(() => {
        const viewport = translationViewport.current;
        if (!viewport) return;
        const update = () => setTranslationScrollable(viewport.scrollHeight > viewport.clientHeight + 1);
        update();
        if (typeof ResizeObserver !== "function") return;
        const observer = new ResizeObserver(update);
        observer.observe(viewport);
        return () => observer.disconnect();
    }, [fullTranslation]);

    let partIndex = 0;
    return (
        <>
            <style>{`
                .dlt-study {
                    --dlt-selection: #b4ddff; --dlt-selection-fill: rgba(70, 137, 197, 0.48);
                    position: absolute; z-index: 1; box-sizing: border-box;
                    display: flex; flex-direction: column; min-width: 0;
                    color: #f6f9ff; background: rgba(16, 24, 35, 0.77);
                    backdrop-filter: blur(6px);
                    border: 1px solid rgba(196, 221, 247, 0.25); border-radius: 10px;
                    padding: 6px 9px 8px; box-shadow: 0 5px 16px rgba(0, 0, 0, 0.22);
                    font-size: clamp(13px, 1.85vh, 16px);
                }
                .dlt-study[data-side="left"], .dlt-study[data-side="right"] {
                    top: 50%; transform: translateY(-50%);
                }
                .dlt-study[data-side="top"], .dlt-study[data-side="bottom"] {
                    left: 50%; transform: translateX(-50%);
                }
                .dlt-study button { font: inherit; color: inherit; cursor: pointer; }
                .dlt-study button:focus-visible, .dlt-study-region:focus-visible {
                    outline: 2px solid white;
                    outline-offset: 2px;
                }
                .dlt-study-actions { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; flex: none; font-size: 0.85em; }
                .dlt-study-actions button {
                    background: rgba(181, 209, 240, 0.14); border: 1px solid transparent;
                    border-radius: 6px; min-height: 27px; padding: 2px 7px;
                }
                .dlt-study-actions .dlt-study-icon { min-width: 27px; padding: 0; font-size: 1.25em; line-height: 1; }
                .dlt-study-actions .dlt-study-close { margin-left: auto; }
                .dlt-study-block-count { color: #d8e5f2; padding: 0 2px; font-variant-numeric: tabular-nums; }
                .dlt-study-scroll-hint { color: #d8e5f2; padding: 0 3px; }
                .dlt-study-content {
                    display: flex; flex-direction: column; min-height: 0; margin-top: 5px;
                    overflow-wrap: anywhere; text-align: center;
                }
                .dlt-study-text, .dlt-study-translation-text {
                    min-height: 1.4em; overflow-y: auto; white-space: pre-wrap;
                    overscroll-behavior-y: contain; touch-action: pan-y;
                    scrollbar-width: thin; scrollbar-color: #62748c transparent;
                }
                .dlt-study-text { max-height: 23vh; line-height: 1.45; }
                .dlt-study-text button {
                    background: transparent; padding: 0 2px; border: 1px solid transparent; border-radius: 6px;
                    vertical-align: top;
                }
                .dlt-study-text[data-layout] button { border-bottom-color: rgba(178, 209, 240, 0.30); }
                .dlt-study-text button[data-current="true"] {
                    color: var(--dlt-selection); background: var(--dlt-selection-fill);
                    border-color: var(--dlt-selection);
                }
                .dlt-study-text[data-glosses="true"] { max-height: 27vh; }
                .dlt-study-text[data-glosses="true"] button {
                    display: inline-flex; flex-direction: column; align-items: center;
                    vertical-align: top; max-width: 100%; white-space: normal; padding: 2px 4px;
                    background: rgba(181, 209, 240, 0.13); margin-bottom: 2px;
                }
                .dlt-study-text[data-glosses="true"] button[data-current="true"] { background: var(--dlt-selection-fill); }
                .dlt-study-gloss { color: #d7e5f4; font-size: 0.79em; line-height: 1.22; }
                .dlt-study-text button[data-current="true"] .dlt-study-gloss { color: var(--dlt-selection); }
                .dlt-study-text[data-layout] button[data-phrase] {
                    color: #211900; background: #ffd84d; border-color: #ffd84d;
                }
                .dlt-study-text[data-layout] button[data-phrase] .dlt-study-gloss { color: #493805; }
                .dlt-study-text button[data-phrase] .dlt-study-source { white-space: pre-wrap; }
                .dlt-study-text[data-layout] button[data-phrase][aria-pressed="true"] {
                    box-shadow: inset 0 0 0 2px #5b4100;
                }
                .dlt-study-text[data-layout] button[data-marked="true"],
                .dlt-study-text button[data-marked="true"] {
                    color: #211900; background: #ffd84d; border-color: #ffd84d;
                }
                .dlt-study-text button[data-marked="true"] .dlt-study-gloss { color: #493805; }
                .dlt-study-text button[data-current="true"][data-marked="true"] { outline: 2px solid #b4ddff; outline-offset: -2px; }
                .dlt-dictionary-actions {
                    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
                    gap: 5px; margin-top: 5px; flex: none; font-size: 0.85em;
                }
                .dlt-dictionary-actions button {
                    background: #1762b8; border: 2px solid transparent; border-radius: 6px; padding: 3px 7px;
                }
                .dlt-dictionary-actions button[data-current="true"] { border-color: #b4ddff; }
                .dlt-study-original { position: relative; display: flex; flex-direction: column; min-height: 0; }
                .dlt-study-original[data-popover="true"] { padding-top: 3.1em; }
                .dlt-study-popover {
                    position: absolute; transform: translateY(-100%); z-index: 2; visibility: hidden;
                    box-sizing: border-box; width: max-content; max-width: min(17em, 100%);
                    padding: 3px 7px; border: 1px solid var(--dlt-selection); border-radius: 4px;
                    color: var(--dlt-selection); background: rgba(25, 48, 73, 0.92); pointer-events: none;
                }
                .dlt-study-popover > span { display: block; max-height: 2.4em; overflow: hidden; }
                .dlt-study-popover::after {
                    content: ""; position: absolute; bottom: -4px; left: var(--dlt-arrow);
                    width: 6px; height: 6px; transform: translateX(-50%) rotate(45deg);
                    background: #193049; border-right: 1px solid var(--dlt-selection);
                    border-bottom: 1px solid var(--dlt-selection);
                }
                .dlt-study-caption { color: #d7e5f4; font-size: 0.8em; flex: none; }
                .dlt-study-word { margin-top: 5px; }
                .dlt-study-word-pair {
                    display: flex; justify-content: center; align-items: baseline; flex-wrap: wrap; gap: 5px;
                    color: var(--dlt-selection);
                }
                .dlt-study-word-pair strong { background: var(--dlt-selection-fill); padding: 0 4px; border-radius: 4px; }
                .dlt-study-translation {
                    display: flex; flex-direction: column; min-height: 0;
                    margin-top: 4px; padding-top: 5px; border-top: 1px solid rgba(191, 217, 242, 0.20);
                }
                .dlt-study-translation-text { line-height: 1.4; text-wrap: pretty; }
            `}</style>
            {regions.map(({ rect }, index) => (
                <button
                    key={index}
                    type="button"
                    className="dlt-study-region"
                    aria-label={`Text block ${index + 1}`}
                    aria-pressed={index === selection.region}
                    onClick={() => selectRegion(index)}
                    style={{
                        position: "absolute", boxSizing: "border-box", padding: 0,
                        left: rect.left * widthFactor, top: rect.top * heightFactor,
                        width: (rect.right - rect.left) * widthFactor,
                        height: (rect.bottom - rect.top) * heightFactor,
                        border: index === selection.region ? "1px solid #9ed1ffbf" : "1px solid #dae9f233",
                        background: "transparent", cursor: "pointer",
                    }}
                />
            ))}
            <section aria-label="Learn English"
                className="dlt-study"
                data-side={panel.side}
                style={{
                    [panel.side]: STUDY_PANEL_MARGIN, width: panel.width, maxHeight: panel.maxHeight,
                }}
            >
                <div className="dlt-study-actions">
                    {regions.length > 1 && (
                        <>
                            <button type="button" className="dlt-study-icon" onClick={() => moveRegion(-1)}
                                aria-label="Previous block" title="Previous block (L1)">‹</button>
                            <span className="dlt-study-block-count">{selection.region + 1} / {regions.length}</span>
                            <button type="button" className="dlt-study-icon" onClick={() => moveRegion(1)}
                                aria-label="Next block" title="Next block (R1)">›</button>
                        </>
                    )}
                    <button type="button" aria-pressed={selection.words} onClick={toggleWords} title="Switch words and phrases (X)">
                        {selection.words ? "Words" : "Phrases"}
                    </button>
                    {failedTranslation && <button type="button" onClick={failedTranslation.retry} title="Retry translation (A)">Retry</button>}
                    {translationScrollable && (
                        <span className="dlt-study-scroll-hint" title="Scroll translation (L2/R2)">L2/R2 ↕</span>
                    )}
                    <button type="button" className="dlt-study-icon dlt-study-close" onClick={dismiss}
                        aria-label="Close" title="Close (B)">×</button>
                </div>
                <div className="dlt-study-content">
                    <div className="dlt-study-original" data-popover={showPopover}>
                        <div ref={studyText} lang="en" className="dlt-study-text" data-layout={activeLayout} data-glosses={showGlosses}>
                            {segments.map(segment => {
                                if (!segment.selectable) return <span key={segment.start}>{reflowStudyText(segment.text)}</span>;
                                const index = partIndex++;
                                const selected = index === selectedIndex;
                                const marked = dictionarySelection.has(dictionaryKey(segment.text, region.text));
                                return (
                                    <button key={segment.start} type="button" aria-pressed={marked}
                                        data-current={selected && !saveFocused}
                                        data-marked={marked}
                                        data-phrase={segment.phrase?.canonical}
                                        ref={selected ? selectedPart : undefined}
                                        onClick={() => toggleDictionaryWord(segment)}>
                                        <span className="dlt-study-source">{marked && <span aria-hidden="true">✓ </span>}{reflowStudyText(segment.text)}</span>
                                        {showGlosses && (
                                            <span className="dlt-study-gloss" lang={targetLanguage} dir="auto">{glossFor(segment.text)}</span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                        {showPopover && selectedWord && (
                            <StudyWordPopover anchor={selectedPart} targetLanguage={targetLanguage}
                                translation={translationText(wordTranslation.value, selectedWord)} />
                        )}
                    </div>
                    {individualWordVisible && activeLayout === "row" && selectedWord && (
                        <div className="dlt-study-word">
                            <div className="dlt-study-word-pair" aria-live="polite">
                                <strong lang="en">{selectedWord}</strong>
                                <span aria-hidden="true">→</span>
                                <span lang={targetLanguage} dir="auto">{translationText(wordTranslation.value, selectedWord)}</span>
                            </div>
                        </div>
                    )}
                    {interlinearError && <div role="alert" className="dlt-study-caption">{interlinearError}</div>}
                    <div className="dlt-study-translation">
                        <div ref={translationViewport} aria-live="polite" className="dlt-study-translation-text"
                            lang={targetConfigured ? targetLanguage : undefined} dir="auto" tabIndex={0} aria-label="Full translation">
                            {fullTranslation}
                        </div>
                    </div>
                </div>
                {(dictionarySelection.size > 0 || saveMessage) && (
                    <div className="dlt-dictionary-actions">
                        {dictionarySelection.size > 0 && (
                            <>
                                <span>Selected: {dictionarySelection.size}</span>
                                <button ref={saveButton} type="button" disabled={saving}
                                    data-current={saveFocused} onClick={() => void saveDictionarySelection()}>
                                    {saving ? "Saving…" : "Save to dictionary (Y)"}
                                </button>
                            </>
                        )}
                        {saveMessage && <span role="status">{saveMessage}</span>}
                    </div>
                )}
            </section>
        </>
    );
}
