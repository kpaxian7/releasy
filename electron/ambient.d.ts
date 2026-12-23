interface Error {
  code?: string | number;
  httpStatus?: number;
  response?: any;
  errors?: any[];
  config?: any;
}
