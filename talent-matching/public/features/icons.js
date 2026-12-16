const icons = {
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  search: 'M18 18l4 4 M20 11a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  bookmark: 'M5 4a1.5 1.5 0 0 1 1.5-1.5h11A1.5 1.5 0 0 1 19 4v17l-7-4.5L5 21z',
  filters: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0m6 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  reset: 'M3 4v6h6M3.5 10A9 9 0 1 1 4 16',
  down: 'M6 9l6 6 6-6',
  arrow: 'M3 12h17m-7-7 7 7-7 7',
  external: 'M6 18 18 6M6 6h12v12',
  plus: 'M5 12h14M12 5v14',
  close: 'M6 6l12 12M6 18 18 6',
  check: 'M4 12l5 5L20 6',
};
export function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  for (const [key, value] of Object.entries({width:size, height:size, viewBox:'0 0 24 24', fill:'none',
    stroke:'currentColor', 'stroke-width':1.8, 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':'true'})) {
    svg.setAttribute(key, value);
  }
  path.setAttribute('d', icons[name]);
  svg.append(path);
  return svg;
}
