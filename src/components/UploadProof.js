import LinkOutIcon from "../icons/LinkOutIcon";
import React from "react";

// For a check the user believes is configured but still fails: a way out to
// the employee portal, where they can upload proof for their admin to review.
const UploadProof = ({ onClickOpen, redirectURI }) => {
  if (!redirectURI) return null;
  return (
    <div className="mt-4 p-3 rounded border border-solid border-blue-200 bg-blue-50">
      <div className="text-sm font-medium">Already set, but still failing?</div>
      <div className="text-sm mt-1">
        <a href={redirectURI} onClick={onClickOpen}>
          Upload proof <LinkOutIcon />
        </a>
      </div>
    </div>
  );
};

export default UploadProof;
