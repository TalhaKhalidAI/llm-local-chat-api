export interface LoginFormValues {
  identifier: string;
  password: string;
  keepSignedIn: boolean;
  twoStepCode?: string;
}

export interface LoginResponse {
  token: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    name: string;
  };
}
