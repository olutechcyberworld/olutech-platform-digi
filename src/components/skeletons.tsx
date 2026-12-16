import type { ReactNode } from "react";

/** One block of a loading screen. It is hidden from screen readers; the wrapper says that the page is loading. */
export function Skeleton({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`skeleton ${className}`} />;
}

export function SkeletonText({ lines = 3, className = "" }: { lines?: number; className?: string }) {
  return (
    <span aria-hidden className={`grid gap-2.5 ${className}`}>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="skeleton skeleton-line" style={{ width: i === lines - 1 && lines > 1 ? "62%" : "100%" }} />
      ))}
    </span>
  );
}

/** The ring that turns beside a button label or in the middle of a small area. */
export function Spinner({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`spinner ${className}`} />;
}

/** The frame of every loading screen: announced once, shaped like the page that is coming. */
export function Loading({ label = "Loading", children, className = "" }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/* ---- Shapes of the real screens ---- */

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <ul className="stack-card divide-y divide-line overflow-hidden">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center justify-between gap-6 px-5 py-4">
          <span className="grid flex-1 gap-2"><Skeleton className="skeleton-line w-28" /><Skeleton className="skeleton-line w-3/5 max-w-xs" /></span>
          <Skeleton className="h-7 w-28 rounded-full" />
        </li>
      ))}
    </ul>
  );
}

export function AccountSkeleton() {
  return (
    <Loading label="Loading your requests">
      <Skeleton className="skeleton-line mt-1 w-44" />
      <div className="mt-8 grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 rounded-card" />)}
      </div>
      <Skeleton className="skeleton-line mt-10 mb-4 w-36" />
      <ListSkeleton />
    </Loading>
  );
}

export function RequestSkeleton() {
  return (
    <Loading label="Loading your request">
      <div className="flex flex-wrap items-center gap-4"><Skeleton className="h-9 w-56" /><Skeleton className="h-7 w-36 rounded-full" /></div>
      <div className="stack-card mt-8 grid gap-4 p-6 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <span key={i} className="grid gap-3"><Skeleton className="h-6 w-6 rounded-full" /><Skeleton className="skeleton-line w-3/4" /></span>)}
      </div>
      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="grid gap-6">
          <div className="stack-card grid gap-4 p-6"><Skeleton className="skeleton-line w-40" /><Skeleton className="h-12 w-48" /><SkeletonText lines={3} /><Skeleton className="h-11 w-36" /></div>
          <div className="stack-card grid gap-4 p-6"><Skeleton className="skeleton-line w-32" /><SkeletonText lines={2} /></div>
        </div>
        <Skeleton className="h-80 rounded-card" />
      </div>
    </Loading>
  );
}

export function DoorSkeleton() {
  return (
    <Loading label="Loading services">
      <Skeleton className="h-10 w-72 max-w-full" />
      <SkeletonText lines={2} className="mt-4 max-w-xl" />
      <div className="mt-10 grid gap-5 sm:grid-cols-2">
        {[0, 1].map((i) => <Skeleton key={i} className="h-40 rounded-card" />)}
      </div>
    </Loading>
  );
}

export function ServiceSkeleton() {
  return (
    <Loading label="Loading the service">
      <Skeleton className="h-10 w-64 max-w-full" />
      <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_22rem]">
        <SkeletonText lines={7} className="max-w-xl" />
        <Skeleton className="h-64 rounded-card" />
      </div>
    </Loading>
  );
}

export function FormSkeleton() {
  return (
    <Loading label="Loading the form">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid gap-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="stack-card grid gap-5 p-6">
              <Skeleton className="skeleton-line w-44" />
              {[0, 1].map((j) => <span key={j} className="grid gap-2"><Skeleton className="skeleton-line w-32" /><Skeleton className="h-11 w-full" /></span>)}
            </div>
          ))}
        </div>
        <Skeleton className="hidden h-72 rounded-card lg:block" />
      </div>
    </Loading>
  );
}

export function AuthSkeleton() {
  return (
    <Loading label="Loading">
      <div className="stack-card grid max-w-md gap-4 p-8"><Skeleton className="h-12 w-full" /><Skeleton className="skeleton-line w-1/2" /><Skeleton className="h-11 w-full" /></div>
    </Loading>
  );
}

export function StaffHomeSkeleton() {
  return (
    <Loading label="Loading the staff summary">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28 rounded-card" />)}</div>
      <Skeleton className="mt-8 h-64 rounded-card" />
    </Loading>
  );
}

export function TableSkeleton({ rows = 6, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <Loading label="Loading the list">
      <div className="stack-card overflow-hidden">
        <div className="flex gap-6 border-b border-line px-5 py-3">{Array.from({ length: cols }, (_, i) => <Skeleton key={i} className="skeleton-line w-24" />)}</div>
        {Array.from({ length: rows }, (_, r) => (
          <div key={r} className="flex gap-6 border-b border-line px-5 py-4 last:border-0">
            {Array.from({ length: cols }, (_, c) => <Skeleton key={c} className={`skeleton-line ${c === 0 ? "w-28" : "w-24"}`} />)}
          </div>
        ))}
      </div>
    </Loading>
  );
}
