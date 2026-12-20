export type BreadcrumbPage = { id: string; title: string };

export default function PageBreadcrumbs({
  workspaceName,
  trail,
  siblings,
  currentId,
  go
}: {
  workspaceName: string;
  trail: BreadcrumbPage[];
  siblings: BreadcrumbPage[];
  currentId: string;
  go: (path: string) => void;
}) {
  const current = trail[trail.length - 1];
  if (!current) return <span className="crumb"><b>{workspaceName}</b></span>;
  return <nav className="crumb page-breadcrumbs" aria-label="Breadcrumb">
    <ol>
      <li>{workspaceName}</li>
      {trail.slice(0, -1).map(page => <li key={page.id}><a href={`#/p/${page.id}`} onClick={event => { event.preventDefault(); go(`/p/${page.id}`); }}>{page.title}</a></li>)}
      <li>{siblings.length > 1
        ? <label><span className="sr-only">Current page and sibling pages</span><select aria-label="Current page and sibling pages" value={currentId} onChange={event => go(`/p/${event.target.value}`)}>
          {siblings.map(page => <option key={page.id} value={page.id}>{page.title}</option>)}
        </select></label>
        : <b aria-current="page">{current.title}</b>}
      </li>
    </ol>
  </nav>;
}
