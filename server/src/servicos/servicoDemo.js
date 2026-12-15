// Dados de demonstração do FIDELI+.
//
// Quem entra pelos botões "Visitante: Cliente" e "Visitante: Dono" cai nas
// contas demo. Para a demo nunca aparecer vazia nem ficar bagunçada por outro
// visitante, este serviço recria o estado de exemplo:
//   - na inicialização da API;
//   - a cada hora (DEMO_RESET_MINUTOS para mudar; DEMO_RESET=off desliga).
//
// Só mexe em dados da demo: as contas demo, os clientes fictícios
// (e-mail @fideli.demo) e os estabelecimentos dos donos demo. Contas reais não
// são tocadas. Tudo roda numa transação com trava, então dois processos não
// restauram ao mesmo tempo e ninguém vê a demo pela metade.

import { pool } from '../configuracao/bancoDados.js';

// Hash bcrypt de "123456" (a mesma senha da migração 003_senha_demo.sql).
const HASH_SENHA_DEMO = '$2a$10$puB826sE83eaCgoL225p9O2bYV8DmHid7Y3xZWU9y4ftj8A7NIneW';
const TRAVA_DEMO = 724311; // chave do pg_advisory_xact_lock
const DIA_MS = 24 * 60 * 60 * 1000;

const CLIENTE_DEMO = { email: 'demo.cliente@fideli.com', cpf: '000.000.000-00', celular: '(11) 90000-0000', nome: 'Cliente Demo' };
const DONO_DEMO = { email: 'demo.dono@fideli.com', cpf: '111.111.111-11', celular: '(11) 90000-1111', nome: 'Dono Demo' };

// Estabelecimento principal (o do Dono Demo) e dois parceiros, para o cliente
// ter mais de um lugar para acompanhar.
const ESTABELECIMENTOS = [
  {
    chave: 'padaria',
    dono: DONO_DEMO,
    nome: 'Padaria Demo FIDELI+',
    endereco: 'Rua das Flores, 123',
    latitude: -23.5505,
    longitude: -46.6333,
    telefone: '(11) 3000-0000',
    abre: '07:00',
    fecha: '20:00',
    saude: true,
    regras: [
      [3, 10],
      [5, 20],
    ],
  },
  {
    chave: 'cafe',
    dono: { email: 'dono.cafe@fideli.demo', cpf: '900.000.000-91', celular: '(11) 98000-0091', nome: 'Marina Duarte' },
    nome: 'Café Grão de Ouro',
    endereco: 'Av. Paulista, 1500',
    latitude: -23.5614,
    longitude: -46.6559,
    telefone: '(11) 3000-0001',
    abre: '08:00',
    fecha: '19:00',
    saude: false,
    regras: [[4, 15]],
  },
  {
    chave: 'restaurante',
    dono: { email: 'dono.restaurante@fideli.demo', cpf: '900.000.000-92', celular: '(11) 98000-0092', nome: 'Carlos Menezes' },
    nome: 'Restaurante Sabor da Vila',
    endereco: 'Rua Augusta, 820',
    latitude: -23.5531,
    longitude: -46.6527,
    telefone: '(11) 3000-0002',
    abre: '11:00',
    fecha: '23:00',
    saude: false,
    regras: [
      [5, 10],
      [10, 25],
    ],
  },
];

// Clientes fictícios da padaria:
// [nome, visitas, dias desde a primeira visita, dias desde a última, favoritou?]
const CLIENTES_FICTICIOS = [
  ['Ana Beatriz Souza', 14, 80, 0, true],
  ['Bruno Henrique Lima', 12, 70, 0, true],
  ['Camila Rodrigues', 9, 60, 2, true],
  ['Diego Fernandes', 8, 55, 4, false],
  ['Eduarda Martins', 6, 45, 0, true],
  ['Felipe Araújo', 5, 40, 6, false],
  ['Gabriela Costa', 5, 30, 1, true],
  ['Henrique Alves', 4, 35, 9, false],
  ['Isabela Ribeiro', 3, 20, 3, false],
  ['João Pedro Santos', 3, 15, 1, true],
  ['Larissa Oliveira', 2, 12, 5, false],
  ['Matheus Carvalho', 2, 8, 2, false],
  ['Natália Pereira', 1, 5, 5, false],
  ['Rafael Gomes', 1, 0, 0, false],
];

// Visitas do Cliente Demo: [estabelecimento, visitas, dias desde a primeira, dias desde a última]
const VISITAS_CLIENTE_DEMO = [
  ['padaria', 7, 40, 1],
  ['cafe', 3, 25, 3],
  ['restaurante', 4, 50, 8],
];

function emailFicticio(nome) {
  const base = nome
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(' ');
  return `${base[0]}.${base[base.length - 1]}@fideli.demo`;
}

// Datas das visitas: espalhadas entre `primeira` e `ultima` dias atrás.
// Determinístico (sem aleatório), para a demo ficar igual a cada reset.
function datasDasVisitas(total, primeira, ultima, agora, deslocamentoMin) {
  const datas = [];
  for (let i = 0; i < total; i++) {
    const fracao = total === 1 ? 1 : i / (total - 1);
    // Curva que concentra as visitas mais recentes (cliente engajado).
    const diasAtras = ultima + (primeira - ultima) * Math.pow(1 - fracao, 1.6);
    let data = new Date(agora.getTime() - diasAtras * DIA_MS);
    data.setHours(8 + ((i * 3 + deslocamentoMin) % 11), (i * 17 + deslocamentoMin) % 60, 0, 0);
    if (data > agora) data = new Date(agora.getTime() - (deslocamentoMin + 5) * 60 * 1000);
    datas.push(data);
  }
  return datas.sort((a, b) => a - b);
}

// Mesmo cálculo do servicoFidelizacao: a n-ésima visita ganha a soma das regras
// em que n é múltiplo do número de visitas da regra.
function descontoDaVisita(numeroVisita, regras) {
  const total = regras.filter(([visitas]) => numeroVisita % visitas === 0).reduce((s, [, pct]) => s + pct, 0);
  return total > 0 ? total : null;
}

async function upsertUsuario(cliente, { email, cpf, celular, nome }, role, senhaHash) {
  const { rows } = await cliente.query(
    `INSERT INTO users (cpf, celular, email, password_hash, role, nome)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (email) DO UPDATE SET
       cpf = EXCLUDED.cpf, celular = EXCLUDED.celular, password_hash = EXCLUDED.password_hash,
       role = EXCLUDED.role, nome = EXCLUDED.nome, updated_at = now()
     RETURNING id`,
    [cpf, celular, email, senhaHash, role, nome]
  );
  return rows[0].id;
}

async function inserirVisitas(cliente, clienteId, est, total, primeira, ultima, agora, deslocamento) {
  const datas = datasDasVisitas(total, primeira, ultima, agora, deslocamento);
  for (let n = 1; n <= datas.length; n++) {
    await cliente.query(
      'INSERT INTO visits (client_id, establishment_id, visited_at, desconto_aplicado, created_at) VALUES ($1, $2, $3, $4, $3)',
      [clienteId, est.id, datas[n - 1], descontoDaVisita(n, est.regras)]
    );
  }
}

export async function restaurarDemo(agora = new Date()) {
  const cliente = await pool.connect();
  try {
    await cliente.query('BEGIN');
    await cliente.query('SELECT pg_advisory_xact_lock($1)', [TRAVA_DEMO]);

    // 1. Contas demo (com a senha padrão de volta) e donos fictícios (sem login).
    const clienteDemoId = await upsertUsuario(cliente, CLIENTE_DEMO, 'cliente', HASH_SENHA_DEMO);
    const donos = {};
    for (const est of ESTABELECIMENTOS) {
      const senha = est.dono === DONO_DEMO ? HASH_SENHA_DEMO : null;
      donos[est.chave] = await upsertUsuario(cliente, est.dono, 'dono', senha);
    }

    // 2. Estabelecimentos: apaga o que os donos demo tiverem (inclusive o que um
    //    visitante criou ou alterou) e recria do zero. O ON DELETE CASCADE leva
    //    junto regras, visitas e favoritos desses estabelecimentos.
    await cliente.query('DELETE FROM establishments WHERE owner_id = ANY($1::int[])', [Object.values(donos)]);

    const estabelecimentos = [];
    for (const est of ESTABELECIMENTOS) {
      const { rows } = await cliente.query(
        `INSERT INTO establishments
           (owner_id, nome, endereco, cidade, estado, latitude, longitude, telefone, hora_abertura, hora_fechamento, saude_parceiro, ativo)
         VALUES ($1, $2, $3, 'São Paulo', 'SP', $4, $5, $6, $7, $8, $9, true)
         RETURNING id`,
        [donos[est.chave], est.nome, est.endereco, est.latitude, est.longitude, est.telefone, est.abre, est.fecha, est.saude]
      );
      const id = rows[0].id;
      for (const [visitas, pct] of est.regras) {
        await cliente.query(
          'INSERT INTO discount_rules (establishment_id, visitas_necessarias, percentual_desconto, ativo) VALUES ($1, $2, $3, true)',
          [id, visitas, pct]
        );
      }
      estabelecimentos.push({ ...est, id });
    }
    const porChave = Object.fromEntries(estabelecimentos.map((e) => [e.chave, e]));

    // 3. O que o Cliente Demo fez em outros lugares, ou de saúde, volta ao início.
    await cliente.query('DELETE FROM visits WHERE client_id = $1', [clienteDemoId]);
    await cliente.query('DELETE FROM favorites WHERE client_id = $1', [clienteDemoId]);
    await cliente.query('DELETE FROM medical_requests WHERE client_id = $1', [clienteDemoId]);
    await cliente.query('DELETE FROM health_data WHERE client_id = $1', [clienteDemoId]);

    // 4. Clientes fictícios da padaria, com visitas e descontos coerentes com as regras.
    const padaria = porChave.padaria;
    for (let i = 0; i < CLIENTES_FICTICIOS.length; i++) {
      const [nome, visitas, primeira, ultima, favorito] = CLIENTES_FICTICIOS[i];
      const numero = String(i + 1).padStart(2, '0');
      const id = await upsertUsuario(
        cliente,
        { email: emailFicticio(nome), cpf: `900.000.000-${numero}`, celular: `(11) 98000-00${numero}`, nome },
        'cliente',
        null
      );
      await cliente.query('DELETE FROM visits WHERE client_id = $1', [id]);
      await inserirVisitas(cliente, id, padaria, visitas, primeira, ultima, agora, i * 7);
      if (favorito) {
        await cliente.query('INSERT INTO favorites (client_id, establishment_id) VALUES ($1, $2)', [id, padaria.id]);
      }
    }

    // 5. Histórico do Cliente Demo: progresso, descontos ganhos e favoritos.
    for (const [chave, visitas, primeira, ultima] of VISITAS_CLIENTE_DEMO) {
      await inserirVisitas(cliente, clienteDemoId, porChave[chave], visitas, primeira, ultima, agora, 3);
    }
    for (const chave of ['padaria', 'cafe']) {
      await cliente.query('INSERT INTO favorites (client_id, establishment_id) VALUES ($1, $2)', [
        clienteDemoId,
        porChave[chave].id,
      ]);
    }
    await cliente.query(
      `INSERT INTO health_data (client_id, plano_nome, carteirinha, validade, alergias, condicoes_especiais)
       VALUES ($1, 'Plano Demo Saúde', '0000 0000 0000 0000', (CURRENT_DATE + INTERVAL '1 year')::date, 'Nenhuma', 'Nenhuma')`,
      [clienteDemoId]
    );

    await cliente.query('COMMIT');
    console.log('[demo] dados de demonstração restaurados');
  } catch (err) {
    await cliente.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    cliente.release();
  }
}

export function agendarRestauracaoDemo() {
  if (process.env.DEMO_RESET === 'off') {
    console.log('[demo] restauração automática desligada (DEMO_RESET=off)');
    return;
  }
  const minutos = Number(process.env.DEMO_RESET_MINUTOS) || 60;

  const executar = () =>
    restaurarDemo().catch((err) => console.error('[demo] falha ao restaurar dados de demonstração:', err.message));

  executar();
  setInterval(executar, minutos * 60 * 1000);
}
