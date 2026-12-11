import React from "react";
import Button from "./Button";
import SprintoIcon from "../icons/SprintoIcon";
import describeSignInReason from "../lib/signInReasons";

// shown while Sprinto refuses the saved token (signInState); the panel goes
// away by itself once Sprinto accepts the token again
const SignInAgain = ({ code, redirectURI, onClickOpen }) => {
  const { message, canSignIn } = describeSignInReason(code);
  return (
    <div className="panel device">
      <div className="flex justify-center pt-2">
        <SprintoIcon height={64} width={64} />
      </div>
      <h1 className="text-base mt-6 mb-0">
        This device isn't reporting to Sprinto
      </h1>
      <p className="text-sm text-gray mt-2" data-testid="sign-in-reason">
        {message}
      </p>
      {canSignIn ? (
        <div className=" fixed bottom-5 right-0 ">
          <div className="text-xs flex justify-end mr-3 text-gray">
            * This will open Sprinto in your web browser
          </div>
          <div className="flex justify-end">
            <Button
              title="Sign in again"
              isPrimary={true}
              onClickOpen={onClickOpen}
              redirectURI={redirectURI}
              className="bg-orangeOne text-white"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default SignInAgain;
