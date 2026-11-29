import { useEffect, useState } from "react";

/**
 * Creates a single object URL for a Blob and revokes it when the blob changes
 * or the component unmounts. Repeated renders reuse the same address, so list
 * rows never accumulate unreleased cover URLs.
 */
const useObjectUrl = (blob) => {
  const [url, setUrl] = useState(null);

  useEffect(() => {
    if (
      typeof Blob === "undefined" ||
      !(blob instanceof Blob) ||
      typeof URL.createObjectURL !== "function"
    ) {
      setUrl(null);
      return undefined;
    }
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
      setUrl(null);
    };
  }, [blob]);

  return url;
};

export default useObjectUrl;
