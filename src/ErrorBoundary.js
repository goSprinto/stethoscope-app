import React from "react";

import { log } from "./lib/bridge";

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  componentDidCatch(error, info) {
    const e = new Error(error);
    this.setState({
      hasError: true,
      error: e,
    });
    log.error(JSON.stringify(e));
  }

  render() {
    if (this.state.hasError) {
      return (
        <>
          <h1>Something went wrong.</h1>
          <pre>{JSON.stringify(this.state.error, null, 3)}</pre>
        </>
      );
    }
    return this.props.children;
  }
}
