const LEGACY_CASE_ACCESS_ROUTE = /^\/(?:data\/)?caseworkers\/[^/]+\/jurisdictions?\/[^/]+\/case-types\/[^/]+\/cases\/[^/]+\/users(?:\/|$)/i;

const getRawPath = request => {
  const url = request.originalUrl || request.url || '';
  const queryIndex = url.indexOf('?');
  return queryIndex === -1 ? url : url.slice(0, queryIndex);
};

const canonicalisePath = path => {
  try {
    return path.split('/').map(segment => decodeURIComponent(segment).split(';')[0]).join('/');
  } catch (error) {
    return null;
  }
};

const blockLegacyCaseAccessRoutes = (request, response, next) => {
  const rawPath = getRawPath(request);
  // Decode each segment and remove path parameters as servlet containers do.
  // This makes encoded letters, encoded separators and semicolon aliases match
  // the same protected route as its canonical spelling.
  const canonicalPath = canonicalisePath(rawPath);
  if (canonicalPath && LEGACY_CASE_ACCESS_ROUTE.test(canonicalPath)) {
    return response.status(404).json({
      error: 'Not Found',
      status: 404,
      message: 'Not Found'
    });
  }

  return next();
};

module.exports = blockLegacyCaseAccessRoutes;
