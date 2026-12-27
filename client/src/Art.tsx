/** Every picture in the app is drawn here, so there is nothing to license and nothing to load. */

const PETALS = [
  { n: 13, at: 0.72, r: 0.3, fill: '#c2410c' },
  { n: 12, at: 0.56, r: 0.27, fill: '#e8590c' },
  { n: 10, at: 0.37, r: 0.23, fill: '#fb7a1c' },
  { n: 7, at: 0.18, r: 0.18, fill: '#ffa238' },
];
export function Bloom({ x = 0, y = 0, r = 40, turn = 0 }: { x?: number; y?: number; r?: number; turn?: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${r})`}>
      {PETALS.map((ring, k) => (
        <g key={k} fill={ring.fill}>
          {Array.from({ length: ring.n }, (_, i) => {
            const a = ((i + k * 0.5) / ring.n) * Math.PI * 2;
            return <circle key={i} cx={+(Math.cos(a) * ring.at).toFixed(3)} cy={+(Math.sin(a) * ring.at).toFixed(3)} r={ring.r} />;
          })}
          <circle r={ring.at} />
        </g>
      ))}
      <circle r="0.1" fill="#ffc46b" />
    </g>
  );
}

export function Logo() {
  return <svg className="logo" viewBox="-1.1 -1.1 2.2 2.2" width="38" height="38" aria-hidden="true"><Bloom r={1} /></svg>;
}

const leaf = 'M0 0C18 -34 62 -46 104 -30C78 4 34 18 0 0Z';
function Leaf({ x, y, turn, s = 1, fill = '#1d5a40' }: { x: number; y: number; turn: number; s?: number; fill?: string }) {
  return <g transform={`translate(${x} ${y}) rotate(${turn}) scale(${s})`}><path d={leaf} fill={fill} /><path d="M4 -1C36 -10 64 -20 96 -28" stroke="#0c2c1f" strokeWidth="2.500" fill="none" opacity=".5" /></g>;
}

/** A woman in profile with marigolds in her hair. */
export function Portrait({ from = 'xMid' }: { from?: 'xMin' | 'xMid' }) {
  const garland = [[452, 92, 27], [478, 124, 29], [490, 163, 30], [489, 204, 30], [475, 243, 28], [450, 274, 25]] as const;
  return (
    <svg className="portrait" viewBox="150 0 620 470" preserveAspectRatio={`${from}YMax slice`} aria-hidden="true">
      <circle cx="430" cy="215" r="205" fill="#ffc64f" />
      <Leaf x={600} y={420} turn={-62} s={1.9} fill="#2b7352" />
      <Leaf x={650} y={450} turn={-28} s={1.7} />
      <Leaf x={232} y={470} turn={-128} s={1.35} fill="#2b7352" />
      {/* bun */}
      <circle cx="546" cy="180" r="80" fill="#123d2b" />
      <g fill="none" stroke="#2b7352" strokeWidth="5" strokeLinecap="round">
        <path d="M500 132C540 104 596 122 606 170" /><path d="M508 162C538 134 580 148 584 184" /><path d="M516 228C552 244 592 226 600 200" /><path d="M524 192C538 172 560 178 560 196" />
      </g>
      {/* blouse, neck and face */}
      <path d="M196 470C226 420 290 398 340 384L442 372C504 388 566 412 592 470Z" fill="#fff" />
      <path d="M340 384C366 412 420 408 442 372L436 262L342 280C346 318 350 352 340 384Z" fill="#7a3f20" />
      <path d="M342 300C362 306 392 296 412 270L438 300L440 352C396 356 360 336 345 322Z" fill="#5e2d14" />
      <path d="M306 88C284 108 272 134 272 160C272 174 268 184 258 200C250 212 244 220 248 226C251 230 258 230 263 231C262 237 257 240 256 246C255 250 259 252 263 253C259 256 257 262 260 267C264 273 262 279 262 286C263 303 280 313 302 310C332 306 360 296 380 276C416 262 440 220 438 168C436 118 360 60 306 88Z" fill="#8f4d29" />
      <path d="M263 253C270 254 277 252 283 248" stroke="#5e2d14" strokeWidth="3" fill="none" strokeLinecap="round" />
      <path d="M256 246C264 243 274 244 283 248C277 254 268 258 260 266C257 262 259 256 263 253C259 252 255 250 256 246Z" fill="#b3361c" />
      <path d="M284 186C294 193 307 193 317 186" stroke="#2a1408" strokeWidth="4.500" fill="none" strokeLinecap="round" />
      <path d="M282 160C294 150 310 150 322 157" stroke="#2a1408" strokeWidth="5" fill="none" strokeLinecap="round" />
      <circle cx="292" cy="140" r="4.500" fill="#d9480f" />
      {/* hair */}
      <path d="M296 104C300 60 360 34 412 50C470 68 500 122 494 182C489 238 462 284 424 296C412 280 408 262 404 244C410 226 400 206 384 204C372 203 364 210 362 220C340 200 336 168 342 140C328 126 312 114 296 104Z" fill="#123d2b" />
      <g fill="none" stroke="#2b7352" strokeWidth="5" strokeLinecap="round">
        <path d="M322 88C366 72 420 88 446 132" /><path d="M356 124C400 116 436 142 450 184" /><path d="M372 172C402 172 426 196 432 232" />
      </g>
      <path d="M384 204C372 203 364 210 362 220C362 238 374 250 384 250C396 250 408 236 404 218C402 209 394 204 384 204Z" fill="#8f4d29" />
      <path d="M382 216C374 218 374 230 380 236" stroke="#5e2d14" strokeWidth="3" fill="none" strokeLinecap="round" />
      <Bloom x={381} y={263} r={11} />
      {garland.map(([x, y, r], i) => <Bloom key={i} x={x} y={y} r={r} turn={i * 17} />)}
      <Bloom x={690} y={418} r={86} turn={8} /><Bloom x={560} y={462} r={58} turn={30} /><Bloom x={216} y={458} r={46} turn={12} />
    </svg>
  );
}

/** Small portraits for the sample team. Anyone else gets their initial. */
export function Face({ id, name, size = 52 }: { id: number; name: string; size?: number }) {
  const looks: Record<string, { bg: string; skin: string; top: string; hair: React.ReactNode; front?: React.ReactNode }> = {
    Asha: { bg: '#ffb21a', skin: '#8f4d29', top: '#fff', hair: <path d="M13 50C10 20 18 8 32 8S54 20 51 50Z" fill="#123d2b" />, front: <><path d="M20 27C21 16 30 13 36 14C42 15 45 20 45 28C38 26 34 22 32 18C30 23 26 26 20 27Z" fill="#123d2b" /><Bloom x={46} y={19} r={7} /></> },
    Dev: { bg: '#bfe0ca', skin: '#7a3f20', top: '#d9480f', hair: null, front: <><path d="M19 27C17 14 25 9 33 9C42 9 47 15 45 27C43 21 39 19 32 19C25 19 21 21 19 27Z" fill="#20130b" /><path d="M20 32C20 46 26 50 32 50S44 46 44 32C42 38 38 39 32 38.500C26 39 22 38 20 32Z" fill="#20130b" /><path d="M28.500 42.500H35.500" stroke="#c98a68" strokeWidth="1.800" strokeLinecap="round" /></> },
    Mira: { bg: '#ffd0b0', skin: '#c98458', top: '#123d2b', hair: <><circle cx="32" cy="9" r="8" fill="#4a2312" /><path d="M17 36C14 18 22 11 32 11S50 18 47 36Z" fill="#4a2312" /></>, front: <path d="M20 28C20 17 26 14 32 14S44 17 44 28C42 22 38 19 27 19C24 21 21 24 20 28Z" fill="#4a2312" /> },
  };
  const l = looks[name];
  if (id === 0) return <svg className="face" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="32" fill="#e3ede5" /><Bloom x={32} y={32} r={19} /></svg>;
  if (!l) return <span className="face initial" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">{name.slice(0, 1)}</span>;
  return (
    <svg className="face" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="32" fill={l.bg} />{l.hair}
      <path d="M10 64C11 53 21 50 32 50S53 53 54 64Z" fill={l.top} /><path d="M26.500 42H37.500V51C35 55 29 55 26.500 51Z" fill={l.skin} />
      <ellipse cx="32" cy="31" rx="12.500" ry="15" fill={l.skin} />
      {l.front}
      <g stroke="#20130b" strokeWidth="1.900" strokeLinecap="round" fill="none"><path d="M25 31C26 30 28 30 29 31M35 31C36 30 38 30 39 31" />{name !== 'Dev' && <path d="M28.500 38.500C30.500 40.300 33.500 40.300 35.500 38.500" />}</g>
    </svg>
  );
}

const ICONS = {
  check: 'M5 12.500 10 17.500 19 7', clock: 'M12 7v5l3.500 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', calendar: 'M4 9h16M8 3v4M16 3v4M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6', left: 'M14.500 5.500 8 12l6.500 6.500', right: 'M9.500 5.500 16 12l-6.500 6.500', search: 'M20 20l-4.500-4.500M17 10.500a6.500 6.500 0 1 1-13 0 6.500 6.500 0 0 1 13 0Z', lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z', close: 'M6 6l12 12M18 6 6 18', out: 'M14 5H6v14h8M11 12h9M17 9l3 3-3 3',
  sliders: 'M4 7h8M18 7h2M4 17h2M12 17h8M18 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM12 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z', plus: 'M12 5v14M5 12h14', down: 'M5.500 9.500 12 16l6.500-6.500',
};
export function Icon({ name, size = 20 }: { name: keyof typeof ICONS; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>;
}
