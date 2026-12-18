import React from "react";

type Props = { items: string[]; loading: boolean };

export function List({ items, loading }: Props): JSX.Element {
  if (loading) {
    return <Spinner />;
  }
  return (
    <ul>
      {items.length > 0 && items.map((it) => (
        <li key={it}>{it.startsWith("x") ? <b>{it}</b> : it}</li>
      ))}
    </ul>
  );
}
