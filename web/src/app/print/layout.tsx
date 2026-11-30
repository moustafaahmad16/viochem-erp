/** Everything printed from VIOCHEM is on A4, upright (portrait), with the same margins. */
export default function PrintLayout({ children }: LayoutProps<"/print">) {
  return (
    <>
      <style>{"@page { size: A4 portrait; margin: 12mm; } @media print { html, body { background: white; } }"}</style>
      {children}
    </>
  );
}
