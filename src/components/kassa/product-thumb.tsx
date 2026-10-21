"use client";

import Image from "next/image";
import { useState } from "react";

// Фото товара; без фото или при ошибке загрузки — плитка с первой буквой названия.
export function ProductThumb({
  name,
  src,
  sizes,
  className,
  letterClass = "text-base",
}: {
  name: string;
  src: string | null;
  sizes: string;
  className: string;
  letterClass?: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      className={`relative block shrink-0 overflow-hidden bg-pos-primary-soft ${className}`}
    >
      {src && !failed ? (
        <Image
          src={src}
          alt={name}
          fill
          sizes={sizes}
          className="object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <span
          className={`absolute inset-0 flex items-center justify-center font-bold uppercase text-pos-primary ${letterClass}`}
        >
          {name.trim().charAt(0)}
        </span>
      )}
    </span>
  );
}
