const serverless = require('serverless-http');
const app = require('../../server');

const handler = serverless(app, {
  basePath: '/.netlify/functions/api'
});

module.exports.handler = async (event, context) => {
  // Ensure CORS preflight OPTIONS returns 204/200 immediately
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': '*'
      }
    };
  }

  const result = await handler(event, context);
  
  if (!result.headers) {
    result.headers = {};
  }
  result.headers['Access-Control-Allow-Origin'] = '*';
  result.headers['Access-Control-Allow-Methods'] = 'GET, HEAD, OPTIONS';
  result.headers['Access-Control-Allow-Headers'] = '*';

  return result;
};
