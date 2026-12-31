# ccd-api-gateway
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Greenkeeper badge](https://badges.greenkeeper.io/hmcts/ccd-api-gateway.svg)](https://greenkeeper.io/)
[![Build Status](https://travis-ci.org/hmcts/ccd-api-gateway.svg?branch=master)](https://travis-ci.org/hmcts/ccd-api-gateway)
[![Docker Build Status](https://img.shields.io/docker/build/hmcts/ccd-api-gateway.svg)](https://hub.docker.com/r/hmcts/ccd-api-gateway)
[![codecov](https://codecov.io/gh/hmcts/ccd-api-gateway/branch/master/graph/badge.svg)](https://codecov.io/gh/hmcts/ccd-api-gateway)
[![Codacy Badge](https://api.codacy.com/project/badge/Grade/f3ab7a7b6b784e76bc23a020628729e5)](https://www.codacy.com/app/adr1ancho/ccd-api-gateway?utm_source=github.com&amp;utm_medium=referral&amp;utm_content=hmcts/ccd-api-gateway&amp;utm_campaign=Badge_Grade)
[![Known Vulnerabilities](https://snyk.io/test/github/hmcts/ccd-api-gateway/badge.svg)](https://snyk.io/test/github/hmcts/ccd-api-gateway)
[![HitCount](http://hits.dwyl.io/hmcts/ccd-api-gateway.svg)](#ccd-api-gateway)
[![Issue Stats](http://issuestats.com/github/hmcts/ccd-api-gateway/badge/pr)](http://issuestats.com/github/hmcts/ccd-api-gateway)

Secured API Gateway integrating with IDAM

## Getting started

```bash
git clone https://github.com/hmcts/ccd-api-gateway.git
cd ccd-api-gateway
```

### Prerequisites

* [Node.js](https://nodejs.org/) >= v24.15.0
* [yarn](https://yarnpkg.com/)
* [Docker](https://www.docker.com)

#### Environment variables

The following environment variables are required:

| Name | Description |
|------|-------------|
| PROXY_AGGREGATED | Base URL of the aggregated API. `http://localhost:4452` for the dockerised local instance. |
| PROXY_DATA | Base URL of the Data Store API. `http://localhost:4452` for the dockerised local instance. |
| PROXY_DEFINITION_IMPORT | Base URL of the Definition Store API. `http://localhost:4451` for the dockerised local instance. |
| PROXY_DEFINITION_DATA | Base URL of the Definition Store API. `http://localhost:4451` for the dockerised local instance. |
| PROXY_DEFINITION_DISPLAY | Base URL of the Definition Store API. `http://localhost:4451` for the dockerised local instance. |
| PROXY_DOCUMENT_MANAGEMENT | Base URL of the remote Document Management API gateway. |
| PROXY_PRINT_SERVICE | Base URL of the CCD Case Data Print Service. `http://localhost:3100` for the dockerised local instance. |
| PROXY_CASE_ACTIVITY | Base URL of the CCD Case Activity API. `http://localhost:3460` for the non-dockerised local instance. |
| IDAM_HMCTS_ACCESS_URL | http://localhost:9002 Base URL for IdAM's HMCTS Acccess service (idam-hmcts-access). default for the dockerised local instance or tunnelled `dev` instance.              |
| IDAM_PUBLIC_WEB_URL  | http://localhost:9002 Base URL for IdAM's public web service (idam-public-web). default for the dockerised local instance or tunnelled `dev` instance.                   |
| IDAM_S2S_URL | Base URL for IdAM's S2S API service (service-auth-provider). `http://localhost:4502` for the dockerised local instance or tunnelled `dev` instance. |
| IDAM_SERVICE_KEY | API Gateway's IDAM S2S micro-service secret key. This must match the IDAM instance it's being run against. |
| IDAM_OAUTH2_CLIENT_SECRET | Secret to be passed to IdAM when obtaining an OAuth2 token. This must match the IdAM instance it's being run against. |
| ADDRESS_LOOKUP_TOKEN | Token for use with the MoJ Address Lookup service. |
| CORS_ORIGIN_WHITELIST | Comma-separated list of authorised origins for Cross-Origin requests. `http://localhost:3451,http://localhost:3452` for the local instances of CCD |
| APPINSIGHTS_INSTRUMENTATIONKEY | Secret for Microsoft Insights logging, can be a dummy string in local. |

**Note:** To support large document uploads via the api gateway, the maximum allowed length for request content is 
configured via *maxAllowedContentLength* property for request filter in **web.config** (config file within source repository). 

### Install dependencies

The project uses [yarn](https://yarnpkg.com/).

To install dependencies please execute the following command:

```bash
yarn install
```

### Managing dependencies:
To update the versions in package.json use:
```bash
$ yarn upgrade-interactive
```
and choose the appropriate version for each dependency.

The jenkins pipeline will check dependency versions for vulnerabilities. If you wish to suppress the issues that the pipeline is looking for you can populate the "yarn-audit-known-issues" file by running:
```bash
$ yarn suppress-cve
```

### Running

Start a local Redis instance on port 6379 before running the gateway directly.
OAuth state is shared by the gateway replicas. Set `REDIS_HOST`, `REDIS_PORT`, `REDIS_SSL_ENABLED` and, when required,
`REDIS_PASSWORD` for an external Redis service. All replicas of a deployment must use the same
`OAUTH_STATE_REDIS_NAMESPACE`. The Helm chart sets it from the release name and namespace.

`/oauth2/state` allows 60 starts per client IP per minute and up to 10,000 pending logins per deployment by default.
The respective settings are `OAUTH_STATE_REQUESTS_PER_MINUTE` and `OAUTH_STATE_MAX_PENDING`.
Set `OAUTH_STATE_TRUSTED_PROXY_HOPS` to match the ingress path when the gateway is reachable only through proxies
that supply the client address. Direct deployments default to the socket address.

```
yarn start
```

to start the API gateway on [http://localhost:3453](http://localhost:3453).

#### Docker

If you want your code to become available to other Docker projects (e.g. for local environment testing), you need to build the image:

```bash
docker-compose build
```

You can run it by executing following command:

```bash
docker-compose up
```

As a result, the API gateway will be started and made available on port `3453`.

## Endpoint tests

The endpoint scenarios run as part of the existing unit-test suite. They exercise the assembled Express application over
HTTP with controlled IdAM and downstream services, covering OAuth, logout, health checks and representative proxy groups.

```bash
yarn test:unit
```

The unit suite uses a Redis test double by default. Set `REDIS_HOST` and any needed connection settings when
running the suite to include integration tests against a Redis 6.0 or later test instance. These tests use independent
gateway instances and a unique Redis namespace for each test.

### Endpoint coverage

| Measure | Route groups covered | Coverage |
|---|---:|---:|
| Baseline | 4 of 17 | 23.5% |
| Current | 17 of 17 | 100.0% |
| Movement | +13 route groups | +76.5 percentage points |

Endpoint coverage measures routes or proxy groups exercised over HTTP. It is separate from NYC source-code coverage.

## Deployed API tests

Deployed-instance API tests use Playwright's API request client. Set `TEST_URL` to the base URL of a running gateway before executing them:

```bash
TEST_URL=https://ccd-api-gateway-web.example.test yarn test:deployed
```

The CNP pipeline supplies `TEST_URL` after deploying the Helm release. `yarn test:smoke` runs tests tagged `@smoke` and writes JUnit and HTML evidence under `smoke-output`. `yarn test:functional` runs tests tagged `@functional` and writes its evidence under `functional-output`. These locations match the HMCTS Jenkins pipeline's standard result and artifact collection paths. Jenkins publishes the JUnit results and adds separate Playwright HTML report links for Preview and AAT smoke and functional stages.

The deployed scenarios use Playwright's API request client and do not launch a browser. The positive OAuth scenario obtains a real one-time authorization code directly from IDAM before exchanging it through the deployed gateway.
