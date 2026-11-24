type ReadPhoto = (id: string) => Promise<Blob | null>;

/** Object URLs live only as long as the selected observation's gallery. */
export function createPhotoGallery(root: HTMLElement, readPhoto?: ReadPhoto) {
  const modal = document.createElement('dialog');
  modal.className = 'photo-view';
  modal.setAttribute('aria-label', 'Field photo');
  modal.innerHTML = '<div><h2>Field photo</h2><button class="secondary" type="button">Close</button></div><img alt="">';
  root.append(modal);
  const full = modal.querySelector('img')!;
  modal.querySelector('button')!.addEventListener('click', () => modal.close());
  let host: HTMLElement | null = null;
  let generation = 0;
  let urls: string[] = [];
  function clear() {
    generation++;
    modal.close();
    full.removeAttribute('src');
    for (const url of urls) URL.revokeObjectURL(url);
    urls = [];
    host = null;
  }
  function render(next: HTMLElement | null, photoIds: string[]) {
    if (host === next) return;
    clear();
    if (!readPhoto || !next || !photoIds.length) return;
    host = next;
    const request = generation;
    for (const [index, id] of photoIds.entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.disabled = true;
      button.textContent = 'Loading photo ' + (index + 1);
      next.append(button);
      void readPhoto(id).then(blob => {
        if (generation !== request) return;
        if (!blob) throw new Error('Photo unavailable');
        const url = URL.createObjectURL(blob);
        urls.push(url);
        const name = 'Field photo ' + (index + 1) + ' of ' + photoIds.length;
        const img = document.createElement('img');
        img.alt = name;
        img.src = url;
        img.addEventListener('error', () => { button.disabled = true; button.textContent = 'Image unavailable'; });
        button.replaceChildren(img);
        button.disabled = false;
        button.addEventListener('click', () => { full.alt = name; full.src = url; modal.showModal(); });
      }).catch(() => { if (request === generation) button.textContent = 'Photo unavailable'; });
    }
  }
  return { render, destroy() { clear(); modal.remove(); } };
}
