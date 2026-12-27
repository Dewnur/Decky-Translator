import { call } from "@decky/api";
import { ConfirmModal, DialogButton, Dropdown, Focusable, Navigation, showModal, TextField } from "@decky/ui";
import { useCallback, useEffect, useState } from "react";

export const DICTIONARY_ROUTE = "/decky-language-tutor/dictionary";

interface DictionaryEntry {
    id: number;
    source: string;
    translation: string;
    target_language: string;
    created_at: string;
    examples: { quote: string; game: string; saved_at: string }[];
}

function formatDate(value: string) {
    return new Date(value).toLocaleDateString();
}

function HighlightedQuote({ quote, source }: { quote: string; source: string }) {
    const escaped = source.split(/\s+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${escaped})(?![\\p{L}\\p{N}])`, "giu");
    return <>{quote.split(pattern).map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : part)}</>;
}

export function DictionaryPage() {
    const [entries, setEntries] = useState<DictionaryEntry[] | null>(null);
    const [selectedId, setSelectedId] = useState<number>();
    const [query, setQuery] = useState("");
    const [game, setGame] = useState<string | null>(null);
    const [draft, setDraft] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    const load = useCallback(async () => {
        setError("");
        try {
            setEntries(await call<[], DictionaryEntry[]>("get_dictionary"));
        } catch {
            setError("Could not load the dictionary.");
        }
    }, []);

    useEffect(() => { void load(); }, [load]);

    const games = [...new Set(entries?.flatMap(entry => entry.examples.map(example => example.game)) ?? [])].sort();
    const activeGame = game !== null && games.includes(game) ? game : null;
    const search = query.trim().toLocaleLowerCase();
    const visible = entries?.filter(entry =>
        (activeGame === null || entry.examples.some(example => example.game === activeGame)) &&
        [entry.source, entry.translation].some(text => text.toLocaleLowerCase().includes(search)),
    ) ?? [];
    const selected = visible.find(entry => entry.id === selectedId) ?? visible[0];

    async function updateTranslation(entry: DictionaryEntry, translation: string) {
        setBusy(true);
        setError("");
        try {
            await call<[number, string], void>("update_dictionary_translation", entry.id, translation);
            setEntries(previous => previous?.map(item => item.id === entry.id ? { ...item, translation } : item) ?? null);
            setDraft(null);
        } catch {
            setError("Could not update the translation.");
        } finally {
            setBusy(false);
        }
    }

    async function deleteEntry(entry: DictionaryEntry) {
        setBusy(true);
        setError("");
        try {
            await call<[number], void>("delete_dictionary_entry", entry.id);
            setEntries(previous => previous?.filter(item => item.id !== entry.id) ?? null);
        } catch {
            setError("Could not delete the entry.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <Focusable className="dlt-dictionary-page" flow-children="column">
            <style>{`
                .dlt-dictionary-page {
                    height: 100%; min-height: 0; box-sizing: border-box; padding: 22px 4vw;
                    display: flex; flex-direction: column; gap: 12px;
                    background: linear-gradient(140deg, #1d283c, #11151e); color: #f4f7ff;
                }
                .dlt-dictionary-page h1, .dlt-dictionary-page h2, .dlt-dictionary-page h3,
                .dlt-dictionary-page p { margin: 0; }
                .dlt-dictionary-heading, .dlt-dictionary-toolbar, .dlt-dictionary-buttons {
                    display: flex; align-items: center; gap: 12px;
                }
                .dlt-dictionary-toolbar > :first-child { flex: 1; }
                .dlt-dictionary-columns { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); gap: 16px; flex: 1; min-height: 0; }
                .dlt-dictionary-list, .dlt-dictionary-detail { overflow: auto; min-height: 0; }
                .dlt-dictionary-list { display: flex; flex-direction: column; gap: 6px; }
                .dlt-dictionary-list button { width: 100%; flex: none; text-align: left; }
                .dlt-dictionary-list button[aria-pressed="true"] { background: #1762b8; color: white; }
                .dlt-dictionary-detail {
                    border-radius: 12px; background: #222c3d; padding: 16px;
                    display: flex; flex-direction: column; gap: 9px; overflow-wrap: anywhere;
                }
                .dlt-dictionary-detail small { color: #bec9da; }
                .dlt-dictionary-detail mark { background: #ffd84d; color: #211900; border-radius: 3px; padding: 0 2px; }
                .dlt-dictionary-detail article { border-top: 1px solid #485772; padding-top: 8px; white-space: pre-wrap; }
                .dlt-dictionary-buttons { flex-wrap: wrap; }
            `}</style>
            <Focusable className="dlt-dictionary-heading" flow-children="row">
                <DialogButton onClick={() => Navigation.NavigateBack()}>Back</DialogButton>
                <h1>My dictionary</h1>
            </Focusable>
            {error && <div role="alert">{error}</div>}
            {entries === null ? (
                error ? <DialogButton onClick={() => void load()}>Retry</DialogButton> : <p>Loading…</p>
            ) : entries.length === 0 ? (
                <p>Select words or phrases in the study overlay to add them here.</p>
            ) : (
                <>
                    <Focusable className="dlt-dictionary-toolbar" flow-children="row">
                        <TextField aria-label="Search dictionary" placeholder="Find a word or phrase" value={query}
                            disabled={busy} onChange={event => { setDraft(null); setQuery(event.target.value); }} />
                        <Dropdown menuLabel="Filter by game" selectedOption={activeGame} disabled={busy}
                            rgOptions={[{ data: null, label: "All games" }, ...games.map(name => ({
                                data: name, label: name || "Unknown game",
                            }))]} onChange={option => { setDraft(null); setGame(option.data); }} />
                    </Focusable>
                    {selected ? (
                        <Focusable className="dlt-dictionary-columns" flow-children="row">
                            <Focusable className="dlt-dictionary-list" flow-children="column">
                                {visible.map(entry => (
                                    <DialogButton key={entry.id} aria-pressed={selected.id === entry.id} disabled={busy}
                                        onClick={() => { setDraft(null); setSelectedId(entry.id); }}>
                                        {entry.source} <small> · {entry.target_language.toUpperCase()}</small>
                                    </DialogButton>
                                ))}
                            </Focusable>
                            <Focusable className="dlt-dictionary-detail" flow-children="column" key={selected.id}>
                                <h2>{selected.source}</h2>
                                <p lang={selected.target_language}>{selected.translation}</p>
                                <small>Added {formatDate(selected.created_at)}</small>
                                {draft !== null && (
                                    <TextField label="Translation" value={draft} focusOnMount disabled={busy}
                                        onChange={event => setDraft(event.target.value)} />
                                )}
                                <Focusable className="dlt-dictionary-buttons" flow-children="row">
                                    {draft === null ? (
                                        <>
                                            <DialogButton disabled={busy} onClick={() => setDraft(selected.translation)}>Edit translation</DialogButton>
                                            <DialogButton disabled={busy} onClick={() => showModal(
                                                <ConfirmModal strTitle="Delete dictionary entry?"
                                                    strDescription={`“${selected.source}” and its examples will be removed.`}
                                                    strOKButtonText="Delete" bDestructiveWarning
                                                    onOK={() => void deleteEntry(selected)} />,
                                            )}>Delete</DialogButton>
                                        </>
                                    ) : (
                                        <>
                                            <DialogButton disabled={busy || !draft.trim()}
                                                onClick={() => void updateTranslation(selected, draft.trim())}>Save</DialogButton>
                                            <DialogButton disabled={busy} onClick={() => setDraft(null)}>Cancel</DialogButton>
                                        </>
                                    )}
                                </Focusable>
                                <h3>Examples</h3>
                                {selected.examples.map((example, index) => (
                                    <article key={index}>
                                        <div><HighlightedQuote quote={example.quote} source={selected.source} /></div>
                                        <small>{example.game || "Unknown game"} · {formatDate(example.saved_at)}</small>
                                    </article>
                                ))}
                            </Focusable>
                        </Focusable>
                    ) : <p>No matching entries.</p>}
                </>
            )}
        </Focusable>
    );
}
