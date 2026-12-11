export default function BrandMark({ className = "h-5 w-5" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M5 3.5h10.5L19.5 7.5V20.5H5V3.5Z"
        fill="#fdfbf7"
        stroke="#1f1b16"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M15.5 3.5v4h4"
        stroke="#1f1b16"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M8.5 3.5v7.5l2-1.5 2 1.5V3.5"
        fill="#1e40af"
        stroke="#1e40af"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
      <path
        d="M8.5 14.5h7M8.5 17.5h4.5"
        stroke="#5e554a"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}
