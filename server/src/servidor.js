import dotenv from 'dotenv';
dotenv.config();

import app from './aplicativo.js';
import { agendarRestauracaoDemo } from './servicos/servicoDemo.js';

const PORT = process.env.PORT || 4000;

app.listen(PORT, () => {
  console.log(`[servidor] FIDELI+ API rodando em http://localhost:${PORT}`);
  agendarRestauracaoDemo();
});
