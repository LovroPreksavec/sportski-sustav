import { Fragment, useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { parseMarkdown, type Block, type Inline } from '../markdown';
import { apiUrl } from '../api';

/** Poveznica unutar aplikacije ide kroz router, a vanjska u novu karticu. */
function A({ href, children }: { href: string; children: ReactNode }) {
  if (href.startsWith('/') && !href.startsWith('/api/')) return <Link to={href}>{children}</Link>;
  return <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a>;
}

function inline(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text': return <Fragment key={i}>{n.v}</Fragment>;
      case 'br': return <br key={i} />;
      case 'b': return <strong key={i}>{inline(n.c)}</strong>;
      case 'i': return <em key={i}>{inline(n.c)}</em>;
      case 'link': return <A key={i} href={n.href}>{inline(n.c)}</A>;
    }
  });
}

function block(b: Block, i: number): ReactNode {
  switch (b.t) {
    // # je najveći naslov opisa, ali ispod naslova stranice (h1 je ime turnira).
    case 'h': return b.level === 1 ? <h2 key={i}>{inline(b.c)}</h2> : b.level === 2 ? <h3 key={i}>{inline(b.c)}</h3> : <h4 key={i}>{inline(b.c)}</h4>;
    case 'p': return <p key={i}>{inline(b.c)}</p>;
    case 'ul': return <ul key={i}>{b.items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ul>;
    case 'ol': return <ol key={i}>{b.items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ol>;
    case 'quote': return <blockquote key={i}>{inline(b.c)}</blockquote>;
    case 'hr': return <hr key={i} />;
    case 'images': return (
      <div key={i} className={`md-images n${Math.min(b.items.length, 3)}`}>
        {b.items.map((x, j) => (
          <a key={j} href={apiUrl(x.src)} target="_blank" rel="noopener noreferrer">
            <img src={apiUrl(x.src)} alt={x.alt} loading="lazy" />
          </a>
        ))}
      </div>
    );
  }
}

/** Opis stranice turnira, nacrtan bez HTML-a iz teksta (vidi markdown.ts). */
export default function RichText({ source }: { source: string }) {
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  return <div className="md">{blocks.map(block)}</div>;
}
