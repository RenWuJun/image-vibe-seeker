// App-rendered dropdown: no native select/menu. Focus stays on the combobox.
function createModelRatings(ratings) {
  const group = document.createElement('span'); group.className = 'model-ratings';
  for (const [key, label] of [['speed', i18n.m('Speed')], ['accuracy', i18n.m('Accuracy')]]) {
    const level = ratings?.[key];
    if (!Number.isInteger(level) || level < 1 || level > 5) continue;
    const metric = document.createElement('span'); metric.className = 'model-rating';
    metric.dataset.level = String(level);
    const explanation = i18n.m('{metric}: {level}/5 (relative estimate)', {metric:label, level});
    i18n.attr(metric, 'title', explanation);
    const text = document.createElement('span'); i18n.text(text, label);
    const track = document.createElement('span'); track.className = 'rating-track'; track.setAttribute('role','img');
    i18n.attr(track, 'aria-label', explanation);
    const fill = document.createElement('span'); fill.className = 'rating-fill'; fill.setAttribute('aria-hidden','true');
    track.append(fill); metric.append(text, track); group.append(metric);
  }
  return group;
}
// Shared option renderer used by the real dropdown and isolated promotion previews.
function createSelectOption(item, id, index, selected = false) {
      const option = document.createElement('button'); option.type = 'button'; option.className = 'select-option';
      option.tabIndex = -1; option.id = `${id}-option-${index}`; option.dataset.value = item.value;
      option.setAttribute('role', 'option'); option.setAttribute('aria-selected', String(selected));
      option.setAttribute('aria-disabled', String(Boolean(item.disabled))); option.disabled = Boolean(item.disabled);
      const title = document.createElement('span'); title.className = 'option-title'; i18n.text(title, item.label); option.append(title);
      for (const text of [item.description, item.metrics]) if (text) { const line = document.createElement('span'); line.className = 'option-detail'; i18n.text(line, text); option.append(line); }
      if (item.ratings) {
        option.classList.add('has-model-ratings');
        option.append(createModelRatings(item.ratings));
      }
      if (item.status) {
        const status = document.createElement('span');
        status.className = 'option-status';
        i18n.text(status, item.status);
        option.append(status);
      }
  return option;
}
class AppSelect extends HTMLElement {
  constructor() {
    super(); this.items = []; this.current = ''; this.active = -1; this.isDisabled = false;
  }
  connectedCallback() {
    this.events = new AbortController();
    const options = { signal: this.events.signal };
    document.addEventListener('pointerdown', event => { if (!this.contains(event.target)) this.close(); }, options);
    document.addEventListener('focusin', event => { if (!this.contains(event.target)) this.close(); }, options);
    window.addEventListener('resize', () => this.close(), options);
    document.addEventListener('scroll', event => { if (!this.list.contains(event.target)) this.close(); }, { ...options, capture: true });
    if (this.trigger) return;
    this.trigger = document.createElement('button'); this.trigger.type = 'button'; this.trigger.className = 'select-trigger';
    this.trigger.id = this.id + '-trigger'; this.trigger.setAttribute('role', 'combobox');
    this.trigger.setAttribute('aria-haspopup', 'listbox'); this.trigger.setAttribute('aria-expanded', 'false');
    const label = document.querySelector(`label[for="${this.id}"]`);
    if (label) { label.htmlFor = this.trigger.id; label.id ||= this.id + '-label'; this.trigger.setAttribute('aria-labelledby', label.id); }
    else i18n.attr(this.trigger, 'aria-label', (this.getAttribute('aria-label') || i18n.m("Choose an option")));
    this.list = document.createElement('div'); this.list.className = 'select-options'; this.list.id = this.id + '-options';
    this.list.setAttribute('role', 'listbox'); this.list.hidden = true;
    this.trigger.setAttribute('aria-controls', this.list.id); this.append(this.trigger, this.list);
    this.trigger.addEventListener('click', () => this.list.hidden ? this.open() : this.close());
    this.trigger.addEventListener('keydown', event => this.keydown(event));
    this.paint();
  }
  disconnectedCallback() { this.events?.abort(); this.close(); }
  setOptions(items) { this.items = items; this.close(); this.paint(); }
  get value() { return this.current; }
  set value(value) {
    const item = this.items.find(item => item.value === value && !item.disabled);
    this.current = item?.value || this.items.find(item => !item.disabled)?.value || '';
    this.paint();
  }
  get disabled() { return this.isDisabled; }
  set disabled(value) { this.isDisabled = Boolean(value); if (this.trigger) this.trigger.disabled = this.isDisabled; if (value) this.close(); }
  paint() {
    if (!this.trigger) return;
    i18n.text(this.trigger, (this.items.find(item => item.value === this.current)?.label || i18n.m("Select")));
    this.list.replaceChildren(...this.items.map((item, index) => {
      const option = createSelectOption(item, this.id, index, item.value === this.current);
      option.addEventListener('pointerdown', event => event.preventDefault());
      option.addEventListener('click', () => this.choose(index));
      return option;
    }));
  }
  open() {
    if (this.disabled || !this.items.length) return;
    document.querySelectorAll('app-select').forEach(select => { if (select !== this) select.close(); });
    this.list.hidden = false; this.trigger.setAttribute('aria-expanded', 'true');
    const rect = this.trigger.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 12, above = rect.top - 12;
    this.list.style.width = `${rect.width}px`; this.list.style.left = `${rect.left}px`;
    this.list.style.maxHeight = `${Math.max(100, Math.min(440, Math.max(below, above)))}px`;
    if (below >= Math.min(300, above)) { this.list.style.top = `${rect.bottom + 4}px`; this.list.style.bottom = 'auto'; }
    else { this.list.style.bottom = `${window.innerHeight - rect.top + 4}px`; this.list.style.top = 'auto'; }
    this.activate(Math.max(0, this.items.findIndex(item => item.value === this.current && !item.disabled)));
  }
  close() { if (!this.list) return; this.list.hidden = true; this.trigger.setAttribute('aria-expanded', 'false'); this.trigger.removeAttribute('aria-activedescendant'); }
  activate(index) {
    if (!this.items[index] || this.items[index].disabled) return;
    this.active = index;
    [...this.list.children].forEach((item, i) => item.classList.toggle('focused', i === index));
    this.trigger.setAttribute('aria-activedescendant', this.list.children[index].id);
    this.list.children[index].scrollIntoView({ block: 'nearest' });
  }
  choose(index) {
    if (this.disabled || !this.items[index] || this.items[index].disabled) return;
    this.value = this.items[index].value; this.close(); this.trigger.focus(); this.dispatchEvent(new Event('change', { bubbles: true }));
  }
  keydown(event) {
    if (event.key === 'Escape' || event.key === 'Tab') { if (event.key === 'Escape' && !this.list.hidden) event.stopPropagation(); this.close(); if (event.key === 'Escape') event.preventDefault(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    if (this.list.hidden) { this.open(); return; }
    if (event.key === 'Enter' || event.key === ' ') { this.choose(this.active); return; }
    const enabled = this.items.map((item, i) => item.disabled ? -1 : i).filter(i => i >= 0);
    const pos = enabled.indexOf(this.active);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1 : Math.max(0, Math.min(enabled.length - 1, pos + (event.key === 'ArrowDown' ? 1 : -1)));
    this.activate(enabled[next]);
  }
}
customElements.define('app-select', AppSelect);
