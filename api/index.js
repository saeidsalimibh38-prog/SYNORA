import { handleRequest } from "../src/server.js";

export const config = {
  api: {
    bodyParser: false
  }
};

export default handleRequest;
