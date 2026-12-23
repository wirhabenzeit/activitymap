import { notFound } from 'next/navigation';

import StatsRecapPreview from './preview';

export default function Page() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <StatsRecapPreview />;
}
