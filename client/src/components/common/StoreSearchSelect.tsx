import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface StoreSearchOption {
  LOCATIONID: number;
  LOCATIONNAME: string;
  ORGLOCATIONREF: string;
}

interface StoreSearchSelectProps {
  id: string;
  stores: StoreSearchOption[];
  /** Selected LOCATIONNAME (e.g. "PH002-MOA" or "ALL") */
  value: string;
  onChange: (locationName: string) => void;
  disabled?: boolean;
  /** Classes applied to the text input so it matches the surrounding filter styling */
  inputClassName?: string;
  placeholder?: string;
  /** When true, prepends an "ALL STORES" option to the dropdown list */
  includeAllOption?: boolean;
  /** Custom label for the ALL option */
  allOptionLabel?: string;
}

/** "PH002-MOA" -> "MOA" */
function getStoreCode(locationName: string): string {
  if (locationName === 'ALL') return 'ALL';
  const idx = locationName.lastIndexOf('-');
  return idx >= 0 ? locationName.slice(idx + 1).trim() : locationName.trim();
}

function formatStoreLabel(store: StoreSearchOption): string {
  if (store.LOCATIONNAME === 'ALL') {
    return store.ORGLOCATIONREF || 'ALL STORES (Consolidated)';
  }
  return `${store.LOCATIONNAME} (${store.ORGLOCATIONREF})`;
}

/**
 * Lower score = better match.
 * 0: exact store code / exact location name / exact ORGLOCATIONREF
 * 1: store code starts with query
 * 2: location name or ORGLOCATIONREF starts with query
 * 3: contains query anywhere
 * -1: no match
 */
function scoreStore(store: StoreSearchOption, q: string): number {
  const name = store.LOCATIONNAME.toLowerCase();
  const code = getStoreCode(store.LOCATIONNAME).toLowerCase();
  const ref = String(store.ORGLOCATIONREF ?? '').toLowerCase();
  const label = formatStoreLabel(store).toLowerCase();

  if (code === q || name === q || ref === q || label === q) return 0;
  if (code.startsWith(q)) return 1;
  if (name.startsWith(q) || ref.startsWith(q)) return 2;
  if (label.includes(q)) return 3;
  return -1;
}

export function StoreSearchSelect({
  id,
  stores,
  value,
  onChange,
  disabled = false,
  inputClassName = 'form-select',
  placeholder = 'Type store code (e.g. MOA) or select...',
  includeAllOption = false,
  allOptionLabel = 'ALL STORES (Consolidated)',
}: StoreSearchSelectProps) {
  const effectiveStores = useMemo<StoreSearchOption[]>(() => {
    if (!includeAllOption) return stores;
    const allEntry: StoreSearchOption = {
      LOCATIONID: -1,
      LOCATIONNAME: 'ALL',
      ORGLOCATIONREF: allOptionLabel,
    };
    return [allEntry, ...stores];
  }, [stores, includeAllOption, allOptionLabel]);

  const selectedStore = useMemo(
    () => effectiveStores.find((s) => s.LOCATIONNAME === value) ?? null,
    [effectiveStores, value]
  );
  const selectedLabel = selectedStore ? formatStoreLabel(selectedStore) : '';

  const [query, setQuery] = useState<string>('');
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [highlightIndex, setHighlightIndex] = useState<number>(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const trimmedQuery = query.trim().toLowerCase();

  const filteredStores = useMemo(() => {
    if (!isEditing || !trimmedQuery) return effectiveStores;
    return effectiveStores
      .map((s) => ({ store: s, score: scoreStore(s, trimmedQuery) }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => a.score - b.score || a.store.LOCATIONNAME.localeCompare(b.store.LOCATIONNAME))
      .map((x) => x.store);
  }, [effectiveStores, trimmedQuery, isEditing]);

  // Close when clicking outside
  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setIsEditing(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isOpen]);

  // Keep highlighted option visible while navigating with arrow keys
  useEffect(() => {
    if (!isOpen || !listRef.current) return;
    const el = listRef.current.children[highlightIndex] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [highlightIndex, isOpen]);

  const commitStore = (store: StoreSearchOption, keepFocus = true) => {
    onChange(store.LOCATIONNAME);
    setIsEditing(false);
    setIsOpen(false);
    setQuery('');
    if (keepFocus) {
      // Select the full label so the next keystroke starts a fresh search
      requestAnimationFrame(() => inputRef.current?.select());
    }
  };

  const handleInputChange = (raw: string) => {
    setQuery(raw);
    setIsEditing(true);
    setIsOpen(true);
    setHighlightIndex(0);

    const q = raw.trim().toLowerCase();
    if (!q) return;

    // Auto-load when the typed text is an exact store code / name / ref match
    // and no other store code still begins with the typed text (avoids hijacking "MOA" vs "MOAX").
    const exactMatches = effectiveStores.filter((s) => scoreStore(s, q) === 0);
    if (exactMatches.length === 1) {
      const competingPrefix = effectiveStores.filter(
        (s) =>
          s.LOCATIONNAME !== exactMatches[0].LOCATIONNAME &&
          getStoreCode(s.LOCATIONNAME).toLowerCase().startsWith(q)
      );
      if (competingPrefix.length === 0) {
        commitStore(exactMatches[0]);
      }
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      setHighlightIndex((i) => Math.min(i + 1, Math.max(filteredStores.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      if (isOpen && filteredStores[highlightIndex]) {
        e.preventDefault();
        commitStore(filteredStores[highlightIndex]);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
      setIsEditing(false);
      setQuery('');
    } else if (e.key === 'Tab') {
      // Commit the top match when tabbing away mid-search
      if (isEditing && trimmedQuery && filteredStores[highlightIndex]) {
        commitStore(filteredStores[highlightIndex], false);
      } else {
        setIsOpen(false);
        setIsEditing(false);
        setQuery('');
      }
    }
  };

  const openList = () => {
    if (disabled || effectiveStores.length === 0) return;
    setIsOpen(true);
    const idx = effectiveStores.findIndex((s) => s.LOCATIONNAME === value);
    setHighlightIndex(idx >= 0 ? idx : 0);
  };

  const displayValue = isEditing ? query : selectedLabel;
  const listboxId = `${id}-listbox`;

  return (
    <div className="store-search-select" ref={wrapperRef}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        className={`${inputClassName} store-search-input`}
        value={displayValue}
        placeholder={effectiveStores.length === 0 ? 'Loading stores... (no stores assigned to your account if this persists)' : placeholder}
        disabled={disabled || effectiveStores.length === 0}
        onFocus={(e) => {
          e.target.select();
          openList();
        }}
        onClick={openList}
        onChange={(e) => handleInputChange(e.target.value)}
        onKeyDown={handleKeyDown}
      />

      {isOpen && (
        <ul className="store-search-menu" role="listbox" id={listboxId} ref={listRef}>
          {filteredStores.length === 0 ? (
            <li className="store-search-empty">
              No store matches “{query.trim()}”
            </li>
          ) : (
            filteredStores.map((s, idx) => {
              const isSelected = s.LOCATIONNAME === value;
              const isHighlighted = idx === highlightIndex;
              return (
                <li
                  key={s.LOCATIONID}
                  role="option"
                  aria-selected={isSelected}
                  className={`store-search-option ${isHighlighted ? 'highlighted' : ''} ${
                    isSelected ? 'selected' : ''
                  }`}
                  onMouseEnter={() => setHighlightIndex(idx)}
                  onMouseDown={(e) => {
                    // Prevent input blur before the click registers
                    e.preventDefault();
                    commitStore(s);
                  }}
                >
                  <span className="store-search-option-code">{getStoreCode(s.LOCATIONNAME)}</span>
                  <span className="store-search-option-label">{formatStoreLabel(s)}</span>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}

interface StoreMultiSelectProps {
  id: string;
  stores: StoreSearchOption[];
  /** Selected LOCATIONNAME values. Empty array `[]` represents ALL STORES. */
  value: string[];
  onChange: (locationNames: string[]) => void;
  disabled?: boolean;
  /** Classes applied to the trigger button so it matches surrounding filter styling */
  inputClassName?: string;
  /** Label shown when value is empty (`[]`) */
  allOptionLabel?: string;
  /** Placeholder inside the dropdown search box */
  searchPlaceholder?: string;
}

/**
 * Searchable multi-select checkbox combobox for selecting one, multiple, or ALL stores.
 * Mirrors PromotionCatalogMultiSelect UX & styling; empty array (`[]`) represents ALL STORES.
 */
export function StoreMultiSelect({
  id,
  stores,
  value,
  onChange,
  disabled = false,
  inputClassName = 'form-select',
  allOptionLabel = 'ALL STORES (Consolidated)',
  searchPlaceholder = 'Search store code (e.g. MOA), name, or ref...',
}: StoreMultiSelectProps) {
  const [query, setQuery] = useState<string>('');
  const [isOpen, setIsOpen] = useState<boolean>(false);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedSet = useMemo(() => new Set(value), [value]);
  const storeMap = useMemo(
    () => new Map(stores.map((s) => [s.LOCATIONNAME, s])),
    [stores]
  );

  const selectedStores = useMemo(
    () =>
      value.map(
        (loc) =>
          storeMap.get(loc) ?? {
            LOCATIONID: -1,
            LOCATIONNAME: loc,
            ORGLOCATIONREF: loc,
          }
      ),
    [value, storeMap]
  );

  const trimmedQuery = query.trim().toLowerCase();

  const filteredStores = useMemo(() => {
    if (!trimmedQuery) return stores;
    return stores
      .map((s) => ({ store: s, score: scoreStore(s, trimmedQuery) }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => a.score - b.score || a.store.LOCATIONNAME.localeCompare(b.store.LOCATIONNAME))
      .map((x) => x.store);
  }, [stores, trimmedQuery]);

  // Close when clicking outside
  useEffect(() => {
    if (!isOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isOpen]);

  // Focus search input when opening
  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [isOpen]);

  const toggleStore = (locationName: string) => {
    if (selectedSet.has(locationName)) {
      onChange(value.filter((loc) => loc !== locationName));
    } else {
      onChange([...value, locationName]);
    }
  };

  const handleSelectFiltered = () => {
    if (filteredStores.length === 0) return;
    const next = new Set(value);
    for (const s of filteredStores) {
      next.add(s.LOCATIONNAME);
    }
    onChange(Array.from(next));
  };

  const handleClearAll = () => {
    onChange([]);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
      setQuery('');
    }
  };

  const summaryLabel =
    stores.length === 0
      ? 'Loading stores...'
      : value.length === 0
      ? allOptionLabel
      : value.length === 1
      ? formatStoreLabel(selectedStores[0]!)
      : `${value.length} Stores Selected`;

  const listboxId = `${id}-listbox`;

  return (
    <div
      className="store-search-select promo-multiselect"
      ref={wrapperRef}
      onKeyDown={handleKeyDown}
    >
      <div className="promo-multiselect-trigger-wrap">
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-haspopup="listbox"
          disabled={disabled || stores.length === 0}
          className={`${inputClassName} promo-multiselect-trigger ${
            value.length > 0 ? 'has-selection' : ''
          }`}
          onClick={() => !(disabled || stores.length === 0) && setIsOpen((prev) => !prev)}
          title={
            value.length > 1
              ? selectedStores.map((s) => formatStoreLabel(s)).join(', ')
              : summaryLabel
          }
        >
          <span className="promo-multiselect-summary text-truncate">{summaryLabel}</span>
          <span className="promo-multiselect-indicators">
            {value.length > 1 && (
              <span className="promo-multiselect-count-badge">{value.length}</span>
            )}
            <ChevronDown
              size={14}
              className={`promo-multiselect-chevron ${isOpen ? 'is-open' : ''}`}
              aria-hidden="true"
            />
          </span>
        </button>

        {value.length > 0 && !disabled && (
          <button
            type="button"
            className="promo-multiselect-inline-clear"
            onClick={(e) => {
              e.stopPropagation();
              handleClearAll();
            }}
            title="Reset to ALL STORES"
            aria-label="Clear selected stores"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {isOpen && (
        <div className="promo-multiselect-dropdown" id={listboxId}>
          {/* Search Bar */}
          <div className="promo-multiselect-search-row">
            <Search size={14} className="promo-multiselect-search-icon" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              className="form-control form-control-sm promo-multiselect-search-input"
              placeholder={searchPlaceholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search stores"
            />
            {query && (
              <button
                type="button"
                className="promo-multiselect-search-clear"
                onClick={() => setQuery('')}
                aria-label="Clear store search query"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Quick Actions */}
          <div className="promo-multiselect-actions">
            <button
              type="button"
              className={`promo-multiselect-action-btn ${value.length === 0 ? 'is-active' : ''}`}
              onClick={handleClearAll}
            >
              All Stores
            </button>
            {trimmedQuery && filteredStores.length > 0 && (
              <button
                type="button"
                className="promo-multiselect-action-btn"
                onClick={handleSelectFiltered}
              >
                Select Matching ({filteredStores.length})
              </button>
            )}
            {value.length > 0 && (
              <button
                type="button"
                className="promo-multiselect-action-btn text-danger ms-auto"
                onClick={handleClearAll}
              >
                Clear ({value.length})
              </button>
            )}
          </div>

          {/* Removable Selected Chips inside Dropdown */}
          {selectedStores.length > 0 && (
            <div className="promo-multiselect-chips" aria-label="Selected stores">
              {selectedStores.map((store) => (
                <span key={store.LOCATIONNAME} className="promo-multiselect-chip">
                  <span
                    className="promo-multiselect-chip-text"
                    title={formatStoreLabel(store)}
                  >
                    {getStoreCode(store.LOCATIONNAME)}
                  </span>
                  <button
                    type="button"
                    className="promo-multiselect-chip-remove"
                    onClick={() => toggleStore(store.LOCATIONNAME)}
                    aria-label={`Remove ${store.LOCATIONNAME}`}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {/* Checkbox List */}
          <ul className="promo-multiselect-list" role="listbox" aria-multiselectable="true">
            {!trimmedQuery && (
              <li
                role="option"
                aria-selected={value.length === 0}
                className={`promo-multiselect-option promo-multiselect-all-opt ${
                  value.length === 0 ? 'selected' : ''
                }`}
                onClick={handleClearAll}
              >
                <span className={`promo-multiselect-checkbox ${value.length === 0 ? 'checked' : ''}`}>
                  {value.length === 0 && <Check size={11} strokeWidth={3} />}
                </span>
                <span className="store-search-option-code">ALL</span>
                <span className="store-search-option-label">{allOptionLabel}</span>
              </li>
            )}

            {filteredStores.length === 0 ? (
              <li className="store-search-empty">
                No store matches “{query.trim()}”
              </li>
            ) : (
              filteredStores.map((s) => {
                const isSelected = selectedSet.has(s.LOCATIONNAME);
                return (
                  <li
                    key={s.LOCATIONID}
                    role="option"
                    aria-selected={isSelected}
                    className={`promo-multiselect-option ${isSelected ? 'selected' : ''}`}
                    onClick={() => toggleStore(s.LOCATIONNAME)}
                  >
                    <span className={`promo-multiselect-checkbox ${isSelected ? 'checked' : ''}`}>
                      {isSelected && <Check size={11} strokeWidth={3} />}
                    </span>
                    <span className="store-search-option-code">{getStoreCode(s.LOCATIONNAME)}</span>
                    <span className="store-search-option-label">{formatStoreLabel(s)}</span>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
